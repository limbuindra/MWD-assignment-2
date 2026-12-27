-- Modules 2-6 (SQLite3): Knowledge, Specialist Booking, Field Inspections,
-- Evidence Retrieval & Retention Policies.

-- Module 2: Knowledge Management, Review & Publication
CREATE TABLE IF NOT EXISTS knowledge_resources (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'guidance',
  project_id TEXT,
  client_id TEXT,
  variant TEXT NOT NULL DEFAULT 'default',
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS knowledge_versions (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL REFERENCES knowledge_resources(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  parent_version_id TEXT REFERENCES knowledge_versions(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'WITHDRAWN', 'REJECTED')),
  effective_date TEXT,
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  is_current_effective INTEGER NOT NULL DEFAULT 0 CHECK (is_current_effective IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  published_at TEXT,
  UNIQUE (resource_id, version_number)
);

CREATE TABLE IF NOT EXISTS knowledge_reviews (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  reviewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
  reviewed_content_hash TEXT NOT NULL,
  comments TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS knowledge_exceptions (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  authoriser_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  rationale TEXT NOT NULL,
  scope TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS knowledge_withdrawals (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
  decided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  decision_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);

-- Module 3: Specialist Booking, Holds & Client Acceptance
CREATE TABLE IF NOT EXISTS specialists (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  skills TEXT NOT NULL DEFAULT '[]',
  experience_years INTEGER NOT NULL DEFAULT 0,
  certifications TEXT NOT NULL DEFAULT '[]',
  cert_valid_until TEXT,
  availability_status TEXT NOT NULL DEFAULT 'AVAILABLE'
    CHECK (availability_status IN ('AVAILABLE', 'UNAVAILABLE'))
);

CREATE TABLE IF NOT EXISTS booking_holds (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  project_id TEXT,
  client_id TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (urgency IN ('STANDARD', 'URGENT')),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'RELEASED')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
  hold_id TEXT REFERENCES booking_holds(id) ON DELETE SET NULL,
  booked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  project_id TEXT,
  client_id TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'REPLACED', 'CANCELLED')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS client_acceptances (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  specialist_id TEXT NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
  accepted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  accepted_by_name TEXT,
  status TEXT NOT NULL DEFAULT 'ACCEPTED'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'INVALIDATED')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Module 4: Field Inspections, Offline Sync & Consolidation
CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  project_id TEXT,
  client_id TEXT,
  inspector_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  guidance_version_id TEXT REFERENCES knowledge_versions(id) ON DELETE SET NULL,
  guidance_content_hash TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'SIGNED')),
  findings TEXT NOT NULL DEFAULT '',
  signed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  signed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inspection_submissions (
  id TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED'
    CHECK (sync_status IN ('SYNCED', 'CONFLICT', 'HOLD_REVIEW')),
  submitted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inspection_revisions (
  id TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  revision_data TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  conflict_flag INTEGER NOT NULL DEFAULT 0 CHECK (conflict_flag IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS consolidated_records (
  id TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  consolidated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  merged_data TEXT NOT NULL DEFAULT '{}',
  source_revision_ids TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Module 6: Retention Policy Metadata
CREATE TABLE IF NOT EXISTS retention_policies (
  id TEXT PRIMARY KEY,
  record_type TEXT NOT NULL UNIQUE,
  retention_years INTEGER NOT NULL,
  description TEXT NOT NULL,
  auto_delete_enabled INTEGER NOT NULL DEFAULT 0 CHECK (auto_delete_enabled IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed retention policy metadata (7y signed inspections, 1y drafts, 2y authority)
INSERT OR IGNORE INTO retention_policies (id, record_type, retention_years, description, auto_delete_enabled) VALUES
  ('ret-signed-inspections', 'SIGNED_INSPECTIONS', 7, 'Signed inspection records and associated historical evidence bundles.', 0),
  ('ret-draft-records', 'DRAFT_RECORDS', 1, 'Unsubmitted or superseded draft knowledge and inspection records.', 0),
  ('ret-authority-statements', 'AUTHORITY_STATEMENTS', 2, 'HR, Project System, and Client Authorisation statements.', 0);

-- Seed baseline specialist directory for Module 3 booking APIs
INSERT OR IGNORE INTO specialists (id, user_id, full_name, email, skills, experience_years, certifications, cert_valid_until, availability_status) VALUES
  ('spec-001', NULL, 'Dr. Priya Nair', 'specialist@example.com', '["structural","offshore","hv"]', 12, '["CEng","GWO-BST"]', '2028-12-31T00:00:00.000Z', 'AVAILABLE'),
  ('spec-002', NULL, 'Marcus Lindholm', 'marcus.lindholm@example.com', '["geotechnical","bridge","ultrasonic"]', 9, '["PE","NDT-L3"]', '2027-06-30T00:00:00.000Z', 'AVAILABLE'),
  ('spec-003', NULL, 'Hannah Okafor', 'hannah.okafor@example.com', '["electrical","substation","safety"]', 7, '["HV-AP","IOSH"]', '2026-01-01T00:00:00.000Z', 'AVAILABLE');

CREATE INDEX IF NOT EXISTS idx_knowledge_versions_resource ON knowledge_versions (resource_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_specialist_window ON bookings (specialist_id, start_at, end_at, status);
CREATE INDEX IF NOT EXISTS idx_booking_holds_specialist_window ON booking_holds (specialist_id, start_at, end_at, status);
CREATE INDEX IF NOT EXISTS idx_inspections_status ON inspections (status);
CREATE INDEX IF NOT EXISTS idx_inspection_revisions_inspection ON inspection_revisions (inspection_id, conflict_flag);
