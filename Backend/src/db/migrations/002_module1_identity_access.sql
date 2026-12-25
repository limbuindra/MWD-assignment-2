-- Module 1 (SQLite3): Identity, Auth & Access Control (FR01, UC12, IN11/12/17, A01/A02/A21/A22)

CREATE TABLE IF NOT EXISTS external_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_subject_id TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider, external_subject_id),
  UNIQUE (user_id, provider)
);

CREATE TABLE IF NOT EXISTS authority_statements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL
    CHECK (source IN ('HR', 'PROJECT_SYSTEM', 'CLIENT_AUTHORISATION_LIST')),
  project_id TEXT,
  client_id TEXT,
  status TEXT NOT NULL
    CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'REVOKED', 'EXPIRED', 'TERMINATED', 'INACTIVE')),
  can_view INTEGER NOT NULL DEFAULT 0 CHECK (can_view IN (0, 1)),
  can_reuse INTEGER NOT NULL DEFAULT 0 CHECK (can_reuse IN (0, 1)),
  statement_data TEXT NOT NULL DEFAULT '{}',
  valid_from TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_authority_statements_lookup
  ON authority_statements (user_id, source, project_id, client_id);

CREATE TABLE IF NOT EXISTS suspensions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_type TEXT NOT NULL
    CHECK (scope_type IN ('USER', 'PROJECT_ASSIGNMENT', 'CLIENT_AUTHORISATION')),
  project_id TEXT,
  client_id TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'LIFTED')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT,
  CHECK (
    (scope_type = 'USER' AND project_id IS NULL AND client_id IS NULL) OR
    (scope_type = 'PROJECT_ASSIGNMENT' AND project_id IS NOT NULL AND client_id IS NULL) OR
    (scope_type = 'CLIENT_AUTHORISATION' AND client_id IS NOT NULL AND project_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_suspensions_user_status ON suspensions (user_id, status);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  subject_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('ALLOW', 'DENY', 'SUCCESS', 'FAILURE')),
  resource TEXT,
  ip_address TEXT,
  user_agent TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_event_type ON audit_log (event_type);
CREATE INDEX IF NOT EXISTS idx_audit_log_subject_user ON audit_log (subject_user_id);
