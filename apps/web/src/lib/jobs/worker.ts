import { hostname } from "node:os";
import {
  defaultJobDeps,
  fanOutWebhooks,
  type JobDeps,
  jobHandlers,
  onDeadJob,
} from "./handlers";
import { runJobTick, type TickReport } from "./runner";

/** A worker id unique per process and tick source; never a secret. */
export function workerId(source: "loop" | "http") {
  const host =
    hostname()
      .replace(/[^A-Za-z0-9.-]/g, "")
      .slice(0, 40) || "host";
  return `${source}:${host}:${process.pid}:${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * One tick shared by `pnpm worker` and the cron HTTP trigger: queue webhook
 * deliveries for new notifications, schedule periodic jobs, run due jobs.
 */
export async function runWorkerTick(
  id: string,
  options: { deps?: JobDeps; maxJobs?: number; deadlineMs?: number } = {},
): Promise<TickReport> {
  const deps = options.deps ?? defaultJobDeps();
  const source = id.startsWith("http:") ? "http" : "loop";
  const beat = (ok: boolean, report?: TickReport) =>
    deps.sql`
      INSERT INTO prigenfi_worker_heartbeats
        (source,last_tick_at,last_ok,last_succeeded,last_dead)
      VALUES (${source},${deps.now()},${ok},${report?.succeeded ?? 0},${report?.dead ?? 0})
      ON CONFLICT (source) DO UPDATE SET last_tick_at=EXCLUDED.last_tick_at,
        last_ok=EXCLUDED.last_ok,last_succeeded=EXCLUDED.last_succeeded,
        last_dead=EXCLUDED.last_dead`.catch(() => undefined);
  try {
    await fanOutWebhooks(deps.sql);
    const report = await tick(deps, id, options);
    await beat(true, report);
    return report;
  } catch (error) {
    await beat(false);
    throw error;
  }
}

function tick(
  deps: JobDeps,
  id: string,
  options: { maxJobs?: number; deadlineMs?: number },
) {
  return runJobTick({
    sql: deps.sql,
    workerId: id,
    handlers: jobHandlers(deps),
    onDead: (job) => onDeadJob(deps.sql, job),
    afterJobs: () => fanOutWebhooks(deps.sql),
    now: deps.now,
    maxJobs: options.maxJobs,
    deadlineMs: options.deadlineMs,
  });
}
