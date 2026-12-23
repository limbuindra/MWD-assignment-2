const ROLES = [
  { code: 'FIELD_ENGINEER', name: 'Field Engineer', description: 'Captures and accesses field knowledge on assigned projects.' },
  { code: 'PROJECT_MANAGER', name: 'Project Manager', description: 'Manages project delivery, memberships, and project knowledge.' },
  { code: 'KNOWLEDGE_AUTHOR', name: 'Knowledge Author', description: 'Creates and updates knowledge records.' },
  { code: 'REVIEWER', name: 'Reviewer', description: 'Reviews technical accuracy and compliance of knowledge items.' },
  { code: 'KNOWLEDGE_STEWARD', name: 'Knowledge Steward', description: 'Curates, governs, and maintains knowledge quality.' },
  { code: 'SPECIALIST', name: 'Specialist', description: 'Provides subject-matter expertise across authorised scopes.' },
  { code: 'PARTNER_USER', name: 'Partner User', description: 'External partner collaborator with scoped project access.' },
  { code: 'CLIENT_REPRESENTATIVE', name: 'Client Representative', description: 'External client representative with scoped client access.' },
  { code: 'SECURITY_ADMINISTRATOR', name: 'Security Administrator', description: 'Manages access suspensions and inspects security audit logs.' },
  { code: 'DIRECTOR', name: 'Director', description: 'Executive oversight across projects and clients.' },
];

const SEED_USERS = [
  { email: 'field.engineer@example.com', fullName: 'Alex Field', accountStatus: 'ACTIVE', roles: ['FIELD_ENGINEER'] },
  { email: 'project.manager@example.com', fullName: 'Morgan Reid', accountStatus: 'ACTIVE', roles: ['PROJECT_MANAGER'] },
  { email: 'knowledge.author@example.com', fullName: 'Jamie Patel', accountStatus: 'ACTIVE', roles: ['KNOWLEDGE_AUTHOR'] },
  { email: 'reviewer@example.com', fullName: 'Taylor Chen', accountStatus: 'ACTIVE', roles: ['REVIEWER'] },
  { email: 'knowledge.steward@example.com', fullName: 'Jordan Brooks', accountStatus: 'ACTIVE', roles: ['KNOWLEDGE_STEWARD'] },
  { email: 'specialist@example.com', fullName: 'Dr. Priya Nair', accountStatus: 'ACTIVE', roles: ['SPECIALIST'] },
  { email: 'partner.user@example.com', fullName: 'Casey Miller', accountStatus: 'ACTIVE', roles: ['PARTNER_USER'] },
  { email: 'client.rep@example.com', fullName: 'Samira Hassan', accountStatus: 'ACTIVE', roles: ['CLIENT_REPRESENTATIVE'] },
  { email: 'security.admin@example.com', fullName: 'Dana Novak', accountStatus: 'ACTIVE', roles: ['SECURITY_ADMINISTRATOR'] },
  { email: 'director@example.com', fullName: 'Robin Gallagher', accountStatus: 'ACTIVE', roles: ['DIRECTOR'] },
];

module.exports = {
  ROLES,
  SEED_USERS,
};
