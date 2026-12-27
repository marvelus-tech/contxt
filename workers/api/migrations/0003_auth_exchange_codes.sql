-- One-time codes: API to GitHub Pages session handoff (cross-site cookie bypass).

CREATE TABLE IF NOT EXISTS auth_exchange_codes (
  code_hash TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES server_sessions(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_auth_exchange_expires ON auth_exchange_codes(expires_at);