-- PrigenFi's own agent: an owner-started, rule-based drafter of proposals that
-- runs on the durable job runner. It holds no credential, sees no amount or
-- balance, and can only create PENDING proposals inside an active mandate.

-- Its proposals need a profile row. host 'prigenfi' can never be given an
-- access key, an OAuth grant or an identity key.
ALTER TABLE prigenfi_research_agents
  DROP CONSTRAINT IF EXISTS prigenfi_research_agents_host_check;
ALTER TABLE prigenfi_research_agents
  ADD CONSTRAINT prigenfi_research_agents_host_check
  CHECK (host IN ('codex','claude','other','prigenfi'));

ALTER TABLE prigenfi_jobs DROP CONSTRAINT IF EXISTS prigenfi_jobs_kind_check;
ALTER TABLE prigenfi_jobs ADD CONSTRAINT prigenfi_jobs_kind_check CHECK (
  kind IN ('proposal-sweep','evidence-reconcile','vault-health',
           'research-freshness','webhook-delivery','prigenfi-agent')
);

ALTER TABLE prigenfi_owner_control_events
  DROP CONSTRAINT IF EXISTS prigenfi_owner_control_events_action_check;
ALTER TABLE prigenfi_owner_control_events
  ADD CONSTRAINT prigenfi_owner_control_events_action_check CHECK (
    action IN ('paused','resumed','mandate-set','mandate-removed',
               'agent-started','agent-stopped')
  );

-- A row exists only while the owner has the agent switched on.
CREATE TABLE IF NOT EXISTS prigenfi_runtime_agents (
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  chain_id INTEGER NOT NULL,
  agent_id UUID NOT NULL REFERENCES prigenfi_research_agents(id) ON DELETE RESTRICT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_run_at TIMESTAMPTZ,
  last_outcome TEXT CHECK (last_outcome IS NULL OR last_outcome ~ '^[a-z-]{3,40}$'),
  -- [{vaultId, result}] with short codes only.
  last_checks JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(last_checks) = 'array'),
  PRIMARY KEY (owner_address, chain_id)
);
CREATE INDEX IF NOT EXISTS prigenfi_runtime_agents_due
  ON prigenfi_runtime_agents (last_run_at NULLS FIRST);
