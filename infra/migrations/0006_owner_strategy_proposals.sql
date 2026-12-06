-- Owner-scoped agent strategy proposals and their append-only decision trail.
-- A proposal is a request for the owner's agreement. It holds NO plaintext
-- amount, calldata, signature, approval, key, balance or private instruction;
-- the owner chooses any amount only at signing time in their own wallet.
-- "approved" means the owner agreed. It is not a signature or an execution.
CREATE TABLE IF NOT EXISTS prigenfi_strategy_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  account_chain_id INTEGER NOT NULL,
  agent_id UUID NOT NULL REFERENCES prigenfi_research_agents(id) ON DELETE RESTRICT,
  idempotency_key UUID NOT NULL,
  request_hash TEXT NOT NULL CHECK (length(request_hash) = 64),
  kind TEXT NOT NULL CHECK (kind IN ('research-only','confidential-vault-deposit')),
  proposal JSONB NOT NULL CHECK (
    jsonb_typeof(proposal) = 'object'
    AND NOT (proposal ?| array['amount','amounts','calldata','callData','data','signature','privateKey','to','value'])
  ),
  policy JSONB NOT NULL CHECK (jsonb_typeof(policy) = 'object'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending','approved','rejected','expired','withdrawn')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  UNIQUE (agent_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS prigenfi_strategy_proposals_owner_recent
  ON prigenfi_strategy_proposals (owner_address, account_chain_id, created_at DESC);
CREATE INDEX IF NOT EXISTS prigenfi_strategy_proposals_due
  ON prigenfi_strategy_proposals (status, expires_at) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS prigenfi_strategy_proposal_decisions (
  id BIGSERIAL PRIMARY KEY,
  proposal_id UUID NOT NULL REFERENCES prigenfi_strategy_proposals(id) ON DELETE RESTRICT,
  actor TEXT NOT NULL CHECK (actor IN ('agent','owner','system')),
  action TEXT NOT NULL CHECK (
    action IN ('proposed','approved','rejected','expired','withdrawn')
  ),
  from_status TEXT CHECK (
    from_status IS NULL OR from_status IN ('pending','approved','rejected','expired','withdrawn')
  ),
  to_status TEXT NOT NULL CHECK (
    to_status IN ('pending','approved','rejected','expired','withdrawn')
  ),
  idempotency_key UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS prigenfi_strategy_proposal_decisions_trail
  ON prigenfi_strategy_proposal_decisions (proposal_id, id);

-- The decision trail is append-only: no UPDATE, DELETE or TRUNCATE.
CREATE OR REPLACE FUNCTION prigenfi_strategy_decisions_append_only()
  RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PRIGENFI_DECISION_TRAIL_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS prigenfi_strategy_decisions_no_mutation
  ON prigenfi_strategy_proposal_decisions;
CREATE TRIGGER prigenfi_strategy_decisions_no_mutation
  BEFORE UPDATE OR DELETE ON prigenfi_strategy_proposal_decisions
  FOR EACH ROW EXECUTE FUNCTION prigenfi_strategy_decisions_append_only();
DROP TRIGGER IF EXISTS prigenfi_strategy_decisions_no_truncate
  ON prigenfi_strategy_proposal_decisions;
CREATE TRIGGER prigenfi_strategy_decisions_no_truncate
  BEFORE TRUNCATE ON prigenfi_strategy_proposal_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION prigenfi_strategy_decisions_append_only();
