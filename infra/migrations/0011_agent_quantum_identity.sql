-- Post-quantum agent identity: owner-registered ML-DSA-65 PUBLIC keys and the
-- verified signature behind each signed proposal. No private key is ever
-- accepted or stored. A signature is provenance only: never wallet authority,
-- owner agreement or permission to move funds.
CREATE TABLE IF NOT EXISTS prigenfi_agent_identity_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES prigenfi_research_agents(id) ON DELETE RESTRICT,
  algorithm TEXT NOT NULL CHECK (algorithm = 'ML-DSA-65'),
  public_key BYTEA NOT NULL CHECK (octet_length(public_key) = 1952),
  fingerprint TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS prigenfi_agent_identity_keys_one_live
  ON prigenfi_agent_identity_keys (agent_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS prigenfi_proposal_provenance (
  proposal_id UUID PRIMARY KEY REFERENCES prigenfi_strategy_proposals(id) ON DELETE RESTRICT,
  identity_key_id UUID NOT NULL REFERENCES prigenfi_agent_identity_keys(id) ON DELETE RESTRICT,
  -- The exact signed text, so the signature can be re-verified later.
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  signature BYTEA NOT NULL CHECK (octet_length(signature) = 3309),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION prigenfi_proposal_provenance_append_only()
  RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PRIGENFI_PROPOSAL_PROVENANCE_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS prigenfi_proposal_provenance_no_mutation
  ON prigenfi_proposal_provenance;
CREATE TRIGGER prigenfi_proposal_provenance_no_mutation
  BEFORE UPDATE OR DELETE ON prigenfi_proposal_provenance
  FOR EACH ROW EXECUTE FUNCTION prigenfi_proposal_provenance_append_only();
DROP TRIGGER IF EXISTS prigenfi_proposal_provenance_no_truncate
  ON prigenfi_proposal_provenance;
CREATE TRIGGER prigenfi_proposal_provenance_no_truncate
  BEFORE TRUNCATE ON prigenfi_proposal_provenance
  FOR EACH STATEMENT EXECUTE FUNCTION prigenfi_proposal_provenance_append_only();
