-- Reference catalog of system roles so POST /api/auth/register works
-- on a fresh database without requiring optional demo seed data (seed.js).

INSERT OR IGNORE INTO roles (id, code, name, description) VALUES
  ('role-field-engineer', 'FIELD_ENGINEER', 'Field Engineer', 'Captures and accesses field knowledge on assigned projects.'),
  ('role-project-manager', 'PROJECT_MANAGER', 'Project Manager', 'Manages project delivery, memberships, and project knowledge.'),
  ('role-knowledge-author', 'KNOWLEDGE_AUTHOR', 'Knowledge Author', 'Creates and updates knowledge records.'),
  ('role-reviewer', 'REVIEWER', 'Reviewer', 'Reviews technical accuracy and compliance of knowledge items.'),
  ('role-knowledge-steward', 'KNOWLEDGE_STEWARD', 'Knowledge Steward', 'Curates, governs, and maintains knowledge quality.'),
  ('role-specialist', 'SPECIALIST', 'Specialist', 'Provides subject-matter expertise across authorised scopes.'),
  ('role-partner-user', 'PARTNER_USER', 'Partner User', 'External partner collaborator with scoped project access.'),
  ('role-client-rep', 'CLIENT_REPRESENTATIVE', 'Client Representative', 'External client representative with scoped client access.'),
  ('role-security-admin', 'SECURITY_ADMINISTRATOR', 'Security Administrator', 'Manages access suspensions and inspects security audit logs.'),
  ('role-director', 'DIRECTOR', 'Director', 'Executive oversight across projects and clients.');
