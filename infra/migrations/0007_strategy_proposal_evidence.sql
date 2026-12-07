-- Owner-supplied, server-verified transaction evidence for approved
-- confidential vault deposit proposals. Each row is a PUBLIC fact the server
-- read from a mined Sepolia receipt: step, tx hash, block, target contract and
-- batch id. No amount, balance, calldata, signature or key is ever stored;
-- confidential amounts stay encrypted on chain. Append-only, like the trail.
CREATE TABLE IF NOT EXISTS prigenfi_strategy_proposal_evidence (
  id BIGSERIAL PRIMARY KEY,
  proposal_id UUID NOT NULL REFERENCES prigenfi_strategy_proposals(id) ON DELETE RESTRICT,
  step TEXT NOT NULL CHECK (step IN ('operator-grant','deposit-join','claim')),
  chain_id INTEGER NOT NULL CHECK (chain_id = 11155111),
  tx_hash CHAR(66) NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  block_number BIGINT NOT NULL CHECK (block_number > 0),
  target_address VARCHAR(42) NOT NULL CHECK (target_address ~ '^0x[0-9a-f]{40}$'),
  batch_id NUMERIC(78,0) CHECK (batch_id IS NULL OR batch_id >= 0),
  idempotency_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, tx_hash),
  UNIQUE (proposal_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS prigenfi_strategy_proposal_evidence_trail
  ON prigenfi_strategy_proposal_evidence (proposal_id, id);

DROP TRIGGER IF EXISTS prigenfi_strategy_evidence_no_mutation
  ON prigenfi_strategy_proposal_evidence;
CREATE TRIGGER prigenfi_strategy_evidence_no_mutation
  BEFORE UPDATE OR DELETE ON prigenfi_strategy_proposal_evidence
  FOR EACH ROW EXECUTE FUNCTION prigenfi_strategy_decisions_append_only();
DROP TRIGGER IF EXISTS prigenfi_strategy_evidence_no_truncate
  ON prigenfi_strategy_proposal_evidence;
CREATE TRIGGER prigenfi_strategy_evidence_no_truncate
  BEFORE TRUNCATE ON prigenfi_strategy_proposal_evidence
  FOR EACH STATEMENT EXECUTE FUNCTION prigenfi_strategy_decisions_append_only();
