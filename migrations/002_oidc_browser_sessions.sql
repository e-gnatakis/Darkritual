-- DARK RITUAL OIDC browser state and session storage.
-- Payloads are AES-256-GCM encrypted by the application; raw cookie tokens
-- are never stored, only domain-separated SHA-256 digests.
CREATE TABLE IF NOT EXISTS dark_ritual_oidc_sessions (
  token_hash BYTEA PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('pending', 'session')),
  encrypted_payload TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS dark_ritual_oidc_sessions_expiry_idx
  ON dark_ritual_oidc_sessions (expires_at);
