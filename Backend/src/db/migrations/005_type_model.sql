-- Type model (report section 6): the types that had no table of their own.
-- Existing free-text columns are moved into them; nothing is discarded.

-- Identity and Access ---------------------------------------------------------
CREATE TABLE organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ASTERION', 'PARTNER', 'CLIENT'))
);

CREATE TABLE offices (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  UNIQUE (organisation_id, name)
);

CREATE TABLE affiliations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
  role TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_until TEXT
);
-- Past affiliations are kept, so a returning contractor stays one user (A05).
CREATE UNIQUE INDEX idx_affiliations_current ON affiliations (user_id) WHERE valid_until IS NULL;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  client_organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT 'STANDARD' CHECK (classification IN ('STANDARD', 'RESTRICTED')),
  competing_group_id TEXT
);

CREATE TABLE project_memberships (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_until TEXT
);
CREATE UNIQUE INDEX idx_memberships_current
  ON project_memberships (project_id, user_id) WHERE valid_until IS NULL;

INSERT INTO organisations (id, name, kind) VALUES
  ('ORG-ASTERION', 'Asterion Global', 'ASTERION'),
  ('PTR-001', 'Harbour Structural Partners', 'PARTNER'),
  ('CLT-001', 'Apex Group', 'CLIENT'),
  ('CLT-002', 'Northwind Energy', 'CLIENT');

INSERT INTO offices (id, organisation_id, name, time_zone) VALUES
  ('OFF-LON', 'ORG-ASTERION', 'London', 'Europe/London'),
  ('OFF-ABZ', 'ORG-ASTERION', 'Aberdeen', 'Europe/London'),
  ('OFF-OSL', 'ORG-ASTERION', 'Oslo', 'Europe/Oslo'),
  ('OFF-RTM', 'ORG-ASTERION', 'Rotterdam', 'Europe/Amsterdam'),
  ('OFF-DXB', 'ORG-ASTERION', 'Dubai', 'Asia/Dubai'),
  ('OFF-SIN', 'ORG-ASTERION', 'Singapore', 'Asia/Singapore'),
  ('OFF-PER', 'ORG-ASTERION', 'Perth', 'Australia/Perth'),
  ('OFF-HOU', 'ORG-ASTERION', 'Houston', 'America/Chicago');

INSERT INTO projects (id, client_organisation_id, name, classification) VALUES
  ('PRJ-001', 'CLT-001', 'Metro Bridge Retrofit', 'STANDARD'),
  ('PRJ-002', 'CLT-002', 'Offshore Substation', 'RESTRICTED');

-- Any other client or project already in use keeps its id as its name.
CREATE TEMP TABLE used_scopes AS
  SELECT project_id, client_id FROM knowledge_resources
  UNION SELECT project_id, client_id FROM inspections
  UNION SELECT project_id, client_id FROM bookings
  UNION SELECT project_id, client_id FROM booking_holds
  UNION SELECT project_id, client_id FROM authority_statements
  UNION SELECT project_id, client_id FROM suspensions;

INSERT OR IGNORE INTO organisations (id, name, kind)
  SELECT DISTINCT client_id, client_id, 'CLIENT' FROM used_scopes WHERE client_id IS NOT NULL;
INSERT OR IGNORE INTO organisations (id, name, kind)
  SELECT 'CLT-UNRECORDED', 'Client not recorded', 'CLIENT'
  WHERE EXISTS (SELECT 1 FROM used_scopes u
                WHERE u.project_id IS NOT NULL AND u.project_id NOT IN (SELECT id FROM projects)
                  AND NOT EXISTS (SELECT 1 FROM used_scopes p
                                  WHERE p.project_id = u.project_id AND p.client_id IS NOT NULL));
INSERT OR IGNORE INTO projects (id, client_organisation_id, name)
  SELECT project_id, COALESCE(MIN(client_id), 'CLT-UNRECORDED'), project_id
  FROM used_scopes WHERE project_id IS NOT NULL GROUP BY project_id;
DROP TABLE used_scopes;

INSERT INTO project_memberships (id, project_id, user_id, role, valid_from)
  SELECT lower(hex(randomblob(16))), project_id, user_id,
         COALESCE(MAX(json_extract(statement_data, '$.projectRole')), 'Member'), MIN(valid_from)
  FROM authority_statements
  WHERE source = 'PROJECT_SYSTEM' AND status = 'ACTIVE' AND project_id IS NOT NULL
    AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
  GROUP BY project_id, user_id;

-- Partner and client accounts are only affiliated where HR data says so; a self-registered
-- partner waits for an administrator, because affiliation carries ownership rights.
INSERT INTO affiliations (id, user_id, organisation_id, role, valid_from)
  SELECT lower(hex(randomblob(16))), t.user_id, t.organisation_id, t.role, t.valid_from
  FROM (
    SELECT u.id AS user_id,
           COALESCE((SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                     WHERE ur.user_id = u.id ORDER BY r.name LIMIT 1), 'Member') AS role,
           u.created_at AS valid_from,
           CASE json_extract(h.statement_data, '$.employmentType')
             WHEN 'PARTNER' THEN 'PTR-001'
             WHEN 'CLIENT' THEN (SELECT MIN(c.client_id) FROM authority_statements c
                                 WHERE c.user_id = u.id AND c.source = 'CLIENT_AUTHORISATION_LIST'
                                   AND c.status = 'ACTIVE')
             ELSE CASE WHEN EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                                    WHERE ur.user_id = u.id
                                      AND r.code IN ('PARTNER_USER', 'CLIENT_REPRESENTATIVE'))
                       THEN NULL ELSE 'ORG-ASTERION' END
           END AS organisation_id
    FROM users u
    JOIN authority_statements h ON h.user_id = u.id AND h.source = 'HR'
    GROUP BY u.id
  ) t
  WHERE t.organisation_id IS NOT NULL;

-- Knowledge Management --------------------------------------------------------
CREATE TABLE knowledge_variants (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL REFERENCES knowledge_resources(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- ApplicabilityContext; an empty value means "any".
  region TEXT NOT NULL DEFAULT '',
  equipment_configuration TEXT NOT NULL DEFAULT '',
  installation TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (resource_id, name),
  UNIQUE (resource_id, region, equipment_configuration, installation)
);

INSERT INTO knowledge_variants (id, resource_id, name, region)
  SELECT lower(hex(randomblob(16))), id,
         CASE variant WHEN 'default' THEN 'General' ELSE variant END,
         CASE variant WHEN 'default' THEN '' ELSE variant END
  FROM knowledge_resources;

ALTER TABLE knowledge_versions ADD COLUMN variant_id TEXT REFERENCES knowledge_variants(id);
UPDATE knowledge_versions
  SET variant_id = (SELECT v.id FROM knowledge_variants v
                    WHERE v.resource_id = knowledge_versions.resource_id);
CREATE INDEX idx_knowledge_versions_variant ON knowledge_versions (variant_id);
ALTER TABLE knowledge_resources DROP COLUMN variant;

CREATE TABLE derivations (
  id TEXT PRIMARY KEY,
  source_version_id TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  derived_version_id TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('TRANSLATION', 'ADAPTATION', 'INCORPORATION')),
  UNIQUE (source_version_id, derived_version_id),
  CHECK (source_version_id <> derived_version_id)
);
INSERT INTO derivations (id, source_version_id, derived_version_id, type)
  SELECT lower(hex(randomblob(16))), d.parent_version_id, d.id, 'ADAPTATION'
  FROM knowledge_versions d
  JOIN knowledge_versions s ON s.id = d.parent_version_id
  WHERE s.resource_id <> d.resource_id;

CREATE TABLE resource_contributions (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  section_ref TEXT NOT NULL,
  contributor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  owner_organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT
);
CREATE INDEX idx_contributions_version ON resource_contributions (version_id);
INSERT INTO resource_contributions (id, version_id, section_ref, contributor_id, owner_organisation_id)
  SELECT lower(hex(randomblob(16))), v.id, 'Whole document', v.author_id,
         COALESCE((SELECT a.organisation_id FROM affiliations a
                   WHERE a.user_id = v.author_id AND a.valid_until IS NULL), 'ORG-ASTERION')
  FROM knowledge_versions v;

CREATE TABLE usage_restrictions (
  id TEXT PRIMARY KEY,
  contribution_id TEXT NOT NULL REFERENCES resource_contributions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('NO_INCORPORATION', 'VIEW_ONLY')),
  set_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  valid_until TEXT,
  UNIQUE (contribution_id, kind)
);

-- A withdrawal request refers to the contributions its owner wants withdrawn.
CREATE TABLE withdrawal_contributions (
  withdrawal_id TEXT NOT NULL REFERENCES knowledge_withdrawals(id) ON DELETE CASCADE,
  contribution_id TEXT NOT NULL REFERENCES resource_contributions(id) ON DELETE CASCADE,
  PRIMARY KEY (withdrawal_id, contribution_id)
);
INSERT INTO withdrawal_contributions (withdrawal_id, contribution_id)
  SELECT w.id, c.id FROM knowledge_withdrawals w
  JOIN resource_contributions c ON c.version_id = w.version_id;

-- Specialist Management -------------------------------------------------------
CREATE TABLE certifications (
  id TEXT PRIMARY KEY,
  specialist_id TEXT NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
  cert_type TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  valid_from TEXT,
  valid_until TEXT,
  verification_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_certifications_specialist ON certifications (specialist_id, cert_type);
INSERT INTO certifications (id, specialist_id, cert_type, valid_until, verification_status)
  SELECT lower(hex(randomblob(16))), s.id, j.value, s.cert_valid_until, 'VERIFIED'
  FROM specialists s, json_each(s.certifications) j;
ALTER TABLE specialists DROP COLUMN certifications;
ALTER TABLE specialists DROP COLUMN cert_valid_until;
ALTER TABLE specialists ADD COLUMN home_office_id TEXT REFERENCES offices(id);
UPDATE specialists SET home_office_id = 'OFF-ABZ' WHERE id = 'spec-001';
UPDATE specialists SET home_office_id = 'OFF-OSL' WHERE id = 'spec-002';
UPDATE specialists SET home_office_id = 'OFF-LON' WHERE id = 'spec-003';

-- Booking ---------------------------------------------------------------------
CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE RESTRICT,
  specialist_id TEXT REFERENCES specialists(id) ON DELETE SET NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  required_cert_types TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'CONFIRMED', 'SUSPENDED', 'COMPLETED', 'CANCELLED')),
  -- SuspensionDetails
  suspension_reason TEXT,
  suspended_at TEXT,
  suspended_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  -- EligibilityEvidence, as checked at confirmation; null where it was never recorded.
  eligibility_evidence TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE booking_holds ADD COLUMN assignment_id TEXT REFERENCES assignments(id);
ALTER TABLE bookings ADD COLUMN assignment_id TEXT REFERENCES assignments(id);

INSERT INTO assignments (id, project_id, specialist_id, start_at, end_at, status, created_at)
  SELECT 'asg-' || h.id, h.project_id, h.specialist_id, h.start_at, h.end_at,
         CASE h.status WHEN 'ACTIVE' THEN 'REQUESTED' WHEN 'CONFIRMED' THEN 'CONFIRMED' ELSE 'CANCELLED' END,
         h.created_at
  FROM booking_holds h;
UPDATE booking_holds SET assignment_id = 'asg-' || id;
INSERT INTO assignments (id, project_id, specialist_id, start_at, end_at, created_at)
  SELECT 'asg-' || b.id, b.project_id, b.specialist_id, b.start_at, b.end_at, b.created_at
  FROM bookings b WHERE b.hold_id IS NULL;
UPDATE bookings SET assignment_id = 'asg-' || COALESCE(hold_id, id);
UPDATE assignments SET
  specialist_id = b.specialist_id, start_at = b.start_at, end_at = b.end_at,
  status = CASE
    WHEN b.status <> 'ACTIVE' THEN 'CANCELLED'
    WHEN b.client_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM client_acceptances a
      WHERE a.booking_id = b.id AND a.specialist_id = b.specialist_id AND a.status = 'ACCEPTED')
      THEN 'REQUESTED'
    ELSE 'CONFIRMED' END
  FROM bookings b WHERE b.assignment_id = assignments.id;

-- Reporting -------------------------------------------------------------------
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  minimum_group_size INTEGER NOT NULL CHECK (minimum_group_size >= 1),
  cells TEXT NOT NULL,
  generated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- One release per period, so successive totals cannot be compared (A20).
  UNIQUE (scope, period_start)
);
