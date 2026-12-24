import type { agentDb } from "../agent-accounts/db";

/**
 * Readiness of the hosted app: database, Sepolia RPC, job queue and the last
 * worker run. The report holds only statuses, counts and ages in seconds:
 * never a URL, host, error message, owner or amount.
 */
export type CheckStatus = "ok" | "degraded" | "down" | "not-configured";
export type ReadinessReport = {
  status: "ok" | "degraded" | "down";
  checkedAt: string;
  checks: {
    database: { status: CheckStatus; schema: "current" | "behind" | null };
    sepoliaRpc: { status: CheckStatus; latencyMs: number | null };
    jobQueue: {
      status: CheckStatus;
      queued: number | null;
      running: number | null;
      dead: number | null;
      oldestDueSeconds: number | null;
    };
    worker: {
      status: CheckStatus;
      lastTickSecondsAgo: number | null;
      lastTickOk: boolean | null;
    };
  };
  executionAllowed: false;
};

/** Periodic jobs run every 60 s, so a healthy worker ticks well inside this. */
export const WORKER_STALE_SECONDS = 300;
/** A due job waiting longer than this means workers are not keeping up. */
export const QUEUE_LAG_SECONDS = 300;
/** The newest table; its absence means migrations are behind the code. */
export const LATEST_SCHEMA_TABLE = "prigenfi_worker_heartbeats";
/** Migration 0015 widened saved-market pool ids to 66 characters. */
export const LATEST_SCHEMA_COLUMN = {
  table: "prigenfi_market_watchlist",
  column: "pair_address",
  length: 66,
} as const;

type Sql = ReturnType<typeof agentDb>;
export type ReadinessDeps = {
  sql: Sql | null;
  /** Resolves to the chain id the RPC reports; rejects on any failure. */
  sepoliaChainId: (() => Promise<number>) | null;
  now: () => Date;
  timeoutMs?: number;
};

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("TIMEOUT")), ms).unref?.(),
    ),
  ]);
}

export async function readinessReport(
  deps: ReadinessDeps,
): Promise<ReadinessReport> {
  const timeout = deps.timeoutMs ?? 4000;
  const now = deps.now();
  const checks: ReadinessReport["checks"] = {
    database: { status: "not-configured", schema: null },
    sepoliaRpc: { status: "not-configured", latencyMs: null },
    jobQueue: {
      status: "not-configured",
      queued: null,
      running: null,
      dead: null,
      oldestDueSeconds: null,
    },
    worker: {
      status: "not-configured",
      lastTickSecondsAgo: null,
      lastTickOk: null,
    },
  };

  const rpc = deps.sepoliaChainId
    ? (async () => {
        const started = Date.now();
        try {
          const id = await within(deps.sepoliaChainId!(), timeout);
          checks.sepoliaRpc = {
            status: id === 11155111 ? "ok" : "down",
            latencyMs: Date.now() - started,
          };
        } catch {
          checks.sepoliaRpc = { status: "down", latencyMs: null };
        }
      })()
    : Promise.resolve();

  const db = deps.sql
    ? (async () => {
        const sql = deps.sql!;
        try {
          const [schema] = await within(
            sql<{ present: boolean }[]>`
              SELECT to_regclass(${LATEST_SCHEMA_TABLE}) IS NOT NULL
                AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema='public' AND table_name=${LATEST_SCHEMA_COLUMN.table}
                    AND column_name=${LATEST_SCHEMA_COLUMN.column}
                    AND character_maximum_length=${LATEST_SCHEMA_COLUMN.length}) AS present`,
            timeout,
          );
          const current = schema?.present === true;
          checks.database = {
            status: current ? "ok" : "degraded",
            schema: current ? "current" : "behind",
          };
        } catch {
          checks.database = { status: "down", schema: null };
          checks.jobQueue.status = "down";
          checks.worker.status = "down";
          return;
        }
        try {
          const [queue] = await within(
            sql<
              {
                queued: number;
                running: number;
                dead: number;
                oldest_due: Date | null;
              }[]
            >`
              SELECT
                count(*) FILTER (WHERE status='queued')::int AS queued,
                count(*) FILTER (WHERE status='running')::int AS running,
                count(*) FILTER (WHERE status='dead')::int AS dead,
                min(run_after) FILTER (WHERE status='queued' AND run_after<=now()) AS oldest_due
              FROM prigenfi_jobs`,
            timeout,
          );
          const lag = queue?.oldest_due
            ? Math.max(
                0,
                Math.round((now.getTime() - queue.oldest_due.getTime()) / 1000),
              )
            : 0;
          checks.jobQueue = {
            status:
              (queue?.dead ?? 0) > 0 || lag > QUEUE_LAG_SECONDS
                ? "degraded"
                : "ok",
            queued: queue?.queued ?? 0,
            running: queue?.running ?? 0,
            dead: queue?.dead ?? 0,
            oldestDueSeconds: lag,
          };
        } catch {
          checks.jobQueue.status = "down";
        }
        try {
          const [beat] = await within(
            sql<{ last_tick_at: Date; last_ok: boolean }[]>`
              SELECT last_tick_at,last_ok FROM prigenfi_worker_heartbeats
              ORDER BY last_tick_at DESC LIMIT 1`,
            timeout,
          );
          if (!beat) {
            checks.worker = {
              status: "down",
              lastTickSecondsAgo: null,
              lastTickOk: null,
            };
          } else {
            const ago = Math.max(
              0,
              Math.round((now.getTime() - beat.last_tick_at.getTime()) / 1000),
            );
            checks.worker = {
              status:
                ago > WORKER_STALE_SECONDS
                  ? "down"
                  : beat.last_ok
                    ? "ok"
                    : "degraded",
              lastTickSecondsAgo: ago,
              lastTickOk: beat.last_ok,
            };
          }
        } catch {
          checks.worker.status = "down";
        }
      })()
    : Promise.resolve();

  await Promise.all([rpc, db]);
  const statuses = Object.values(checks).map((check) => check.status);
  const status =
    checks.database.status === "down" ||
    checks.database.status === "not-configured"
      ? "down"
      : statuses.every((s) => s === "ok")
        ? "ok"
        : "degraded";
  return {
    status,
    checkedAt: now.toISOString(),
    checks,
    executionAllowed: false,
  };
}
