import { agentDb } from "../agent-accounts/db";
import {
  assertNoAmountKeys,
  backoffSeconds,
  JOB_LEASE_SECONDS,
  type JobKind,
  jobErrorCode,
  PERIODIC_JOBS,
  periodicDedupeKey,
} from "./policy";

/**
 * Postgres job runner. Any number of workers (the `pnpm worker` loop, the
 * cron HTTP trigger, or both) may run at once: a job is claimed with
 * `FOR UPDATE SKIP LOCKED` under a lease, so exactly one worker holds it.
 * A worker that dies loses its lease and the job is reclaimed; every
 * completion and failure is conditional on still holding the lease.
 */
type Sql = ReturnType<typeof agentDb>;

export type JobRow = {
  id: string;
  kind: JobKind;
  dedupe_key: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

export async function enqueueJob(
  sql: Sql,
  job: {
    kind: JobKind;
    dedupeKey: string;
    payload?: Record<string, unknown>;
    runAfter?: Date;
    maxAttempts?: number;
  },
): Promise<string | null> {
  const payload = assertNoAmountKeys(job.payload ?? {});
  const rows = await sql<{ id: string }[]>`
    INSERT INTO prigenfi_jobs (kind,dedupe_key,payload,run_after,max_attempts)
    VALUES (${job.kind},${job.dedupeKey},${sql.json(payload as never)},
      ${job.runAfter ?? new Date()},${job.maxAttempts ?? 5})
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`;
  return rows[0]?.id ?? null;
}

/** Enqueue each periodic job once per time bucket (idempotent). */
export async function schedulePeriodicJobs(sql: Sql, now: Date) {
  let created = 0;
  for (const job of PERIODIC_JOBS) {
    const id = await enqueueJob(sql, {
      kind: job.kind,
      dedupeKey: periodicDedupeKey(job.kind, job.everySeconds, now),
      maxAttempts: 3,
    });
    if (id) created++;
  }
  return created;
}

/** Claim up to `limit` due jobs for this worker under a fresh lease. */
export async function claimJobs(sql: Sql, workerId: string, limit: number) {
  // A lease that expired on the last allowed attempt is dead-lettered, not retried.
  await sql`
    UPDATE prigenfi_jobs SET status='dead',last_error='LEASE_EXPIRED',
      locked_by=NULL,locked_until=NULL,updated_at=now(),finished_at=now()
    WHERE status='running' AND locked_until<now() AND attempts>=max_attempts`;
  return sql<JobRow[]>`
    UPDATE prigenfi_jobs j SET status='running',locked_by=${workerId},
      locked_until=now()+make_interval(secs=>${JOB_LEASE_SECONDS}),
      attempts=j.attempts+1,updated_at=now()
    FROM (
      SELECT id FROM prigenfi_jobs
      WHERE (status='queued' AND run_after<=now())
         OR (status='running' AND locked_until<now() AND attempts<max_attempts)
      ORDER BY run_after,id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    ) due
    WHERE j.id=due.id
    RETURNING j.id::text AS id,j.kind,j.dedupe_key,j.payload,j.attempts,j.max_attempts`;
}

export async function completeJob(
  sql: Sql,
  id: string,
  workerId: string,
  result: string,
) {
  const rows = await sql`
    UPDATE prigenfi_jobs SET status='succeeded',result=${result.slice(0, 200)},
      last_error=NULL,locked_by=NULL,locked_until=NULL,updated_at=now(),finished_at=now()
    WHERE id=${id} AND status='running' AND locked_by=${workerId}
    RETURNING id`;
  return rows.length === 1;
}

/** Requeue with backoff, or dead-letter after the last attempt. */
export async function failJob(
  sql: Sql,
  job: Pick<JobRow, "id" | "attempts">,
  workerId: string,
  code: string,
  random: () => number = Math.random,
): Promise<"retry" | "dead" | "lost"> {
  const delay = backoffSeconds(job.attempts, random);
  const rows = await sql<{ status: string }[]>`
    UPDATE prigenfi_jobs SET
      status=CASE WHEN attempts>=max_attempts THEN 'dead' ELSE 'queued' END,
      run_after=now()+make_interval(secs=>${delay}),
      last_error=${code},locked_by=NULL,locked_until=NULL,updated_at=now(),
      finished_at=CASE WHEN attempts>=max_attempts THEN now() ELSE NULL END
    WHERE id=${job.id} AND status='running' AND locked_by=${workerId}
    RETURNING status`;
  if (!rows.length) return "lost";
  return rows[0].status === "dead" ? "dead" : "retry";
}

export type JobHandler = (job: JobRow) => Promise<string>;
export type TickReport = {
  scheduled: number;
  claimed: number;
  succeeded: number;
  retried: number;
  dead: number;
  lost: number;
};

/**
 * One worker tick: schedule periodic jobs, then claim and run due jobs until
 * none are left, `maxJobs` ran, or the deadline passed. Handlers return a
 * short result code; a thrown error is stored only as a short code.
 */
export async function runJobTick(options: {
  workerId: string;
  handlers: Record<JobKind, JobHandler>;
  onDead?: (job: JobRow) => Promise<void>;
  afterJobs?: () => Promise<void>;
  now?: () => Date;
  maxJobs?: number;
  deadlineMs?: number;
  batch?: number;
  sql?: Sql;
}): Promise<TickReport> {
  const sql = options.sql ?? agentDb();
  const started = Date.now();
  const maxJobs = options.maxJobs ?? 50;
  const report: TickReport = {
    scheduled: await schedulePeriodicJobs(
      sql,
      (options.now ?? (() => new Date()))(),
    ),
    claimed: 0,
    succeeded: 0,
    retried: 0,
    dead: 0,
    lost: 0,
  };
  while (
    report.claimed < maxJobs &&
    Date.now() - started < (options.deadlineMs ?? 50_000)
  ) {
    const jobs = await claimJobs(
      sql,
      options.workerId,
      Math.min(options.batch ?? 5, maxJobs - report.claimed),
    );
    if (!jobs.length) break;
    report.claimed += jobs.length;
    for (const job of jobs) {
      try {
        const result = await options.handlers[job.kind](job);
        if (await completeJob(sql, job.id, options.workerId, result))
          report.succeeded++;
        else report.lost++;
      } catch (error) {
        const outcome = await failJob(
          sql,
          job,
          options.workerId,
          jobErrorCode(error),
        );
        if (outcome === "dead") {
          report.dead++;
          await options.onDead?.(job);
        } else if (outcome === "retry") report.retried++;
        else report.lost++;
      }
    }
    await options.afterJobs?.();
  }
  return report;
}

/** Operator view: queue depth and dead letters, counts only. */
export async function jobHealth(sql: Sql = agentDb()) {
  const rows = await sql<
    { queued: number; running: number; dead: number; oldest_due: Date | null }[]
  >`
    SELECT
      count(*) FILTER (WHERE status='queued')::int AS queued,
      count(*) FILTER (WHERE status='running')::int AS running,
      count(*) FILTER (WHERE status='dead')::int AS dead,
      min(run_after) FILTER (WHERE status='queued' AND run_after<=now()) AS oldest_due
    FROM prigenfi_jobs`;
  return rows[0];
}
