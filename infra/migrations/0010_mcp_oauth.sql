-- OAuth 2.1 authorization for the hosted owner-scoped MCP endpoint (/api/mcp).
-- Numbered 0010: 0009 is reserved for durable jobs (Build 3).
--
-- Every token, code and refresh token is a random 256-bit value stored ONLY as
-- a SHA-256 hash. A grant is bound to exactly one owner-chosen research
-- profile and one resource (audience = the canonical MCP endpoint URL). An
-- ERC-1271 grant is also bound to the live browser session that consented and
-- is revalidated against the account contract on every use. Nothing here is a
-- wallet signature, spending permission, amount, calldata or balance.

-- Dynamically registered public clients (RFC 7591; deprecated by MCP
-- 2026-07-28 but kept for backwards compatibility). Client ID Metadata
-- Document clients are resolved on demand and are not stored here.
CREATE TABLE IF NOT EXISTS prigenfi_oauth_clients (
  client_id TEXT PRIMARY KEY CHECK (client_id ~ '^pfc_[0-9a-f]{32}$'),
  client_name VARCHAR(100) NOT NULL,
  redirect_uris TEXT[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One-time authorization codes (60 s), PKCE S256 only.
CREATE TABLE IF NOT EXISTS prigenfi_oauth_codes (
  code_hash TEXT PRIMARY KEY CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 4 AND 512),
  redirect_uri TEXT NOT NULL CHECK (length(redirect_uri) BETWEEN 8 AND 512),
  code_challenge TEXT NOT NULL CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource TEXT NOT NULL CHECK (length(resource) BETWEEN 8 AND 512),
  scope TEXT NOT NULL,
  agent_id UUID NOT NULL REFERENCES prigenfi_research_agents(id) ON DELETE CASCADE,
  owner_address VARCHAR(42) NOT NULL,
  chain_id INTEGER NOT NULL,
  auth_kind TEXT NOT NULL CHECK (auth_kind IN ('eoa','erc1271')),
  auth_session_hash TEXT CHECK (auth_session_hash IS NULL OR auth_session_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  CHECK (auth_kind='eoa' OR auth_session_hash IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS prigenfi_oauth_codes_expiry
  ON prigenfi_oauth_codes (expires_at);

-- A grant: one client, one profile, one audience. Revoking it kills every
-- access and refresh token issued under it.
CREATE TABLE IF NOT EXISTS prigenfi_oauth_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 4 AND 512),
  agent_id UUID NOT NULL REFERENCES prigenfi_research_agents(id) ON DELETE CASCADE,
  owner_address VARCHAR(42) NOT NULL,
  chain_id INTEGER NOT NULL,
  auth_kind TEXT NOT NULL CHECK (auth_kind IN ('eoa','erc1271')),
  auth_session_hash TEXT CHECK (auth_session_hash IS NULL OR auth_session_hash ~ '^[0-9a-f]{64}$'),
  resource TEXT NOT NULL CHECK (length(resource) BETWEEN 8 AND 512),
  scope TEXT NOT NULL,
  -- Hash of the one-time code that created this grant: a replayed code
  -- revokes the grant (OAuth 2.1 authorization code reuse).
  origin_code_hash TEXT NOT NULL UNIQUE CHECK (origin_code_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  window_count INTEGER NOT NULL DEFAULT 0 CHECK (window_count >= 0),
  CHECK (auth_kind='eoa' OR auth_session_hash IS NOT NULL),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS prigenfi_oauth_grants_agent
  ON prigenfi_oauth_grants (agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS prigenfi_oauth_grants_owner
  ON prigenfi_oauth_grants (owner_address, chain_id) WHERE revoked_at IS NULL;

-- Access tokens (short-lived) and refresh tokens (single use, rotated).
-- A replayed, already-rotated refresh token revokes the whole grant.
CREATE TABLE IF NOT EXISTS prigenfi_oauth_tokens (
  token_hash TEXT PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  grant_id UUID NOT NULL REFERENCES prigenfi_oauth_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  CHECK (kind='refresh' OR used_at IS NULL)
);
CREATE INDEX IF NOT EXISTS prigenfi_oauth_tokens_grant
  ON prigenfi_oauth_tokens (grant_id, kind);
