-- Worker heartbeats for the readiness check. One row per tick source
-- ('loop' = `pnpm worker`, 'http' = the cron trigger). Counts only: no job
-- payloads, hosts, error text or owner data.
CREATE TABLE IF NOT EXISTS prigenfi_worker_heartbeats (
  source TEXT PRIMARY KEY CHECK (source IN ('loop','http')),
  last_tick_at TIMESTAMPTZ NOT NULL,
  last_ok BOOLEAN NOT NULL,
  last_succeeded INTEGER NOT NULL DEFAULT 0 CHECK (last_succeeded >= 0),
  last_dead INTEGER NOT NULL DEFAULT 0 CHECK (last_dead >= 0)
);
