const ROLE_POLICIES = [
  {
    key: 'field-engineer',
    roleCode: 'FIELD_ENGINEER',
    roleName: 'Field Engineer',
    path: '/api/roles/field-engineer',
    allowedRoles: ['FIELD_ENGINEER', 'DIRECTOR'],
    description: 'Access field operations and capture field knowledge.',
  },
  {
    key: 'project-manager',
    roleCode: 'PROJECT_MANAGER',
    roleName: 'Project Manager',
    path: '/api/roles/project-manager',
    allowedRoles: ['PROJECT_MANAGER', 'DIRECTOR'],
    description: 'Manage project delivery, memberships, and project knowledge.',
  },
  {
    key: 'knowledge-author',
    roleCode: 'KNOWLEDGE_AUTHOR',
    roleName: 'Knowledge Author',
    path: '/api/roles/knowledge-author',
    allowedRoles: ['KNOWLEDGE_AUTHOR', 'KNOWLEDGE_STEWARD', 'DIRECTOR'],
    description: 'Create and update knowledge records.',
  },
  {
    key: 'reviewer',
    roleCode: 'REVIEWER',
    roleName: 'Reviewer',
    path: '/api/roles/reviewer',
    allowedRoles: ['REVIEWER', 'KNOWLEDGE_STEWARD', 'DIRECTOR'],
    description: 'Review technical accuracy and compliance of knowledge items.',
  },
  {
    key: 'knowledge-steward',
    roleCode: 'KNOWLEDGE_STEWARD',
    roleName: 'Knowledge Steward',
    path: '/api/roles/knowledge-steward',
    allowedRoles: ['KNOWLEDGE_STEWARD', 'DIRECTOR'],
    description: 'Curate, govern, and maintain knowledge quality.',
  },
  {
    key: 'specialist',
    roleCode: 'SPECIALIST',
    roleName: 'Specialist',
    path: '/api/roles/specialist',
    allowedRoles: ['SPECIALIST', 'DIRECTOR'],
    description: 'Provide subject-matter expertise across authorised scopes.',
  },
  {
    key: 'partner-user',
    roleCode: 'PARTNER_USER',
    roleName: 'Partner User',
    path: '/api/roles/partner-user',
    allowedRoles: ['PARTNER_USER', 'PROJECT_MANAGER', 'DIRECTOR'],
    description: 'External partner collaboration workspace.',
  },
  {
    key: 'client-representative',
    roleCode: 'CLIENT_REPRESENTATIVE',
    roleName: 'Client Representative',
    path: '/api/roles/client-representative',
    allowedRoles: ['CLIENT_REPRESENTATIVE', 'PROJECT_MANAGER', 'DIRECTOR'],
    description: 'External client review and sign-off workspace.',
  },
  {
    key: 'security-admin',
    roleCode: 'SECURITY_ADMINISTRATOR',
    roleName: 'Security Administrator',
    path: '/api/roles/security-admin',
    allowedRoles: ['SECURITY_ADMINISTRATOR'],
    description: 'Manage access suspensions and security audit logs.',
  },
  {
    key: 'director',
    roleCode: 'DIRECTOR',
    roleName: 'Director',
    path: '/api/roles/director',
    allowedRoles: ['DIRECTOR'],
    description: 'Executive oversight across all projects and clients.',
  },
];

function userHasAnyRole(userRoles, allowedRoles) {
  const roles = Array.isArray(userRoles) ? userRoles : [];
  return allowedRoles.some((role) => roles.includes(role));
}

module.exports = {
  ROLE_POLICIES,
  userHasAnyRole,
};
