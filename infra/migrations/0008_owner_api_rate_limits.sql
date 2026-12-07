-- Fixed-window rate limits for owner and sign-in API routes, shared atomically
-- across serverless instances. The subject is a SHA-256 hash of the owner
-- address (signed-in routes) or of the client IP (sign-in routes): no raw IP
-- address, wallet address, key or request body is stored.
CREATE TABLE IF NOT EXISTS prigenfi_api_rate_limits (
  scope TEXT NOT NULL CHECK (scope ~ '^[a-z][a-z0-9:-]{1,40}$'),
  subject_hash TEXT NOT NULL CHECK (subject_hash ~ '^[0-9a-f]{64}$'),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (scope, subject_hash)
);
CREATE INDEX IF NOT EXISTS prigenfi_api_rate_limits_window_idx
  ON prigenfi_api_rate_limits (window_started_at);
