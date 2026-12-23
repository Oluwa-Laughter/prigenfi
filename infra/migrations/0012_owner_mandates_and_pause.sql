-- Owner mandates (standing limits on what agents may PROPOSE) and the owner's
-- pause switch. No amount, balance, signature or key is stored. A mandate is
-- never a budget or permission to move funds.
CREATE TABLE IF NOT EXISTS prigenfi_owner_mandates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  chain_id INTEGER NOT NULL,
  rules JSONB NOT NULL CHECK (
    jsonb_typeof(rules) = 'object'
    AND NOT (rules ?| array['amount','amounts','budget','calldata','callData',
                            'data','signature','privateKey','value'])
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  -- Set when the owner replaces or removes the mandate; old ones are kept.
  ended_at TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS prigenfi_owner_mandates_one_current
  ON prigenfi_owner_mandates (owner_address, chain_id) WHERE ended_at IS NULL;

-- A row here means every agent of this owner is paused.
CREATE TABLE IF NOT EXISTS prigenfi_owner_pauses (
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  chain_id INTEGER NOT NULL,
  paused_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_address, chain_id)
);

-- Append-only trail of the owner's own control changes.
CREATE TABLE IF NOT EXISTS prigenfi_owner_control_events (
  id BIGSERIAL PRIMARY KEY,
  owner_address VARCHAR(42) NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  chain_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (
    action IN ('paused','resumed','mandate-set','mandate-removed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS prigenfi_owner_control_events_recent
  ON prigenfi_owner_control_events (owner_address, chain_id, id DESC);
CREATE INDEX IF NOT EXISTS prigenfi_strategy_proposals_owner_vault
  ON prigenfi_strategy_proposals
    (owner_address, account_chain_id, (proposal->>'vaultId'), created_at DESC)
  WHERE kind = 'confidential-vault-deposit';

CREATE OR REPLACE FUNCTION prigenfi_owner_control_events_append_only()
  RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PRIGENFI_OWNER_CONTROL_TRAIL_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS prigenfi_owner_control_events_no_mutation
  ON prigenfi_owner_control_events;
CREATE TRIGGER prigenfi_owner_control_events_no_mutation
  BEFORE UPDATE OR DELETE ON prigenfi_owner_control_events
  FOR EACH ROW EXECUTE FUNCTION prigenfi_owner_control_events_append_only();
DROP TRIGGER IF EXISTS prigenfi_owner_control_events_no_truncate
  ON prigenfi_owner_control_events;
CREATE TRIGGER prigenfi_owner_control_events_no_truncate
  BEFORE TRUNCATE ON prigenfi_owner_control_events
  FOR EACH STATEMENT EXECUTE FUNCTION prigenfi_owner_control_events_append_only();
