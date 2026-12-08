-- Durable jobs, chain reconciliation, vault health, research freshness and
-- owner notifications (Master C Build 3). Operator-applied, idempotent.
-- Nothing here stores an amount, calldata, a signature or a private key; JSON
-- payloads reject amount/calldata-shaped keys.

-- Postgres job queue. Workers claim with FOR UPDATE SKIP LOCKED and a lease;
-- a crashed worker's lease expires and the job is reclaimed. Retries back off
-- exponentially; a job that exhausts max_attempts is dead-lettered
-- (status 'dead') and kept for inspection.
CREATE TABLE IF NOT EXISTS prigenfi_jobs (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (
    kind IN ('proposal-sweep','evidence-reconcile','vault-health',
             'research-freshness','webhook-delivery')
  ),
  -- Idempotency: one job per key, ever (periodic jobs use a time bucket).
  dedupe_key TEXT NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 3 AND 200),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(payload) = 'object'
    AND NOT (payload ?| array['amount','amounts','calldata','callData','data',
                              'signature','privateKey','secret','value'])
  ),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued','running','succeeded','dead')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_by TEXT CHECK (locked_by IS NULL OR length(locked_by) BETWEEN 3 AND 120),
  locked_until TIMESTAMPTZ,
  -- Short machine codes only; never exception text, URLs or response bodies.
  last_error TEXT CHECK (last_error IS NULL OR last_error ~ '^[A-Z0-9_:-]{1,80}$'),
  result TEXT CHECK (result IS NULL OR result ~ '^[A-Za-z0-9_:,=-]{1,200}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  CHECK (status <> 'running' OR (locked_by IS NOT NULL AND locked_until IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS prigenfi_jobs_due
  ON prigenfi_jobs (run_after, id) WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS prigenfi_jobs_dead
  ON prigenfi_jobs (updated_at DESC) WHERE status = 'dead';

-- Chain reconciliation of owner-linked evidence. Evidence rows stay
-- append-only; their current chain position lives here. 'reorged' means the
-- transaction was seen in a block that is no longer canonical and has not
-- been re-included yet.
CREATE TABLE IF NOT EXISTS prigenfi_evidence_reconciliation (
  evidence_id BIGINT PRIMARY KEY
    REFERENCES prigenfi_strategy_proposal_evidence(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (
    status IN ('missing','reorged','failed','confirmed','final')
  ),
  block_number BIGINT CHECK (block_number IS NULL OR block_number > 0),
  block_hash CHAR(66) CHECK (block_hash IS NULL OR block_hash ~ '^0x[0-9a-f]{64}$'),
  block_timestamp TIMESTAMPTZ,
  confirmations INTEGER NOT NULL DEFAULT 0 CHECK (confirmations >= 0),
  reorg_count INTEGER NOT NULL DEFAULT 0 CHECK (reorg_count >= 0),
  batch_state TEXT CHECK (
    batch_state IS NULL OR batch_state IN
      ('pending','dispatched','finalized','canceled','not-yet-opened','unknown')
  ),
  batch_checked_at TIMESTAMPTZ,
  first_checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  final_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS prigenfi_evidence_reconciliation_open
  ON prigenfi_evidence_reconciliation (checked_at) WHERE status <> 'final';

-- Last observed deposit health of each pinned vault (public chain facts).
CREATE TABLE IF NOT EXISTS prigenfi_vault_health (
  vault_id TEXT PRIMARY KEY CHECK (vault_id ~ '^[a-z0-9_]{2,64}$'),
  status TEXT NOT NULL CHECK (status IN ('consistent','inconsistent','unavailable')),
  deposits_paused BOOLEAN,
  block_number BIGINT CHECK (block_number IS NULL OR block_number > 0),
  paused_since TIMESTAMPTZ,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Age of the newest research reference behind each open proposal.
CREATE TABLE IF NOT EXISTS prigenfi_proposal_research_freshness (
  proposal_id UUID PRIMARY KEY
    REFERENCES prigenfi_strategy_proposals(id) ON DELETE RESTRICT,
  newest_observed_at TIMESTAMPTZ NOT NULL,
  stale BOOLEAN NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- In-app notification center. One row per (owner, event); never an amount.
CREATE TABLE IF NOT EXISTS prigenfi_notifications (
  id BIGSERIAL PRIMARY KEY,
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  chain_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (
    kind IN ('proposal-new','approval-expiring','batch-finalized',
             'keeper-late','vault-paused')
  ),
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) BETWEEN 3 AND 200),
  payload JSONB NOT NULL CHECK (
    jsonb_typeof(payload) = 'object'
    AND NOT (payload ?| array['amount','amounts','calldata','callData','data',
                              'signature','privateKey','secret','value'])
  ),
  webhook_status TEXT CHECK (
    webhook_status IS NULL OR webhook_status IN ('queued','delivered','failed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  UNIQUE (owner_address, chain_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS prigenfi_notifications_owner_recent
  ON prigenfi_notifications (owner_address, chain_id, id DESC);
CREATE INDEX IF NOT EXISTS prigenfi_notifications_webhook_pending
  ON prigenfi_notifications (id) WHERE webhook_status IS NULL;

-- One outbound webhook per owner and chain. The HMAC secret is shown to the
-- owner once and stored only AES-256-GCM encrypted under the operator key
-- (PRIGENFI_AUTH_PROOF_KEY), bound to owner and chain.
CREATE TABLE IF NOT EXISTS prigenfi_owner_webhooks (
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  chain_id INTEGER NOT NULL,
  url TEXT NOT NULL CHECK (length(url) BETWEEN 10 AND 300),
  secret_ciphertext TEXT NOT NULL CHECK (secret_ciphertext ~ '^v1\.[0-9a-f]{24}\.[0-9a-f]{32}\.[0-9a-f]+$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_delivery_at TIMESTAMPTZ,
  last_failure_at TIMESTAMPTZ,
  PRIMARY KEY (owner_address, chain_id)
);
