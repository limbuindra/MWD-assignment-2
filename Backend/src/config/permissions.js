/**
 * Single Role-Permission Map for Asterion Nexus (FR01, UC12).
 * Roles are stored as data in SQLite (`roles` + `user_roles`);
 * this config maps role codes to granular permissions with no separate
 * auth code per role.
 */
const ROLE_PERMISSION_MAP = Object.freeze({
  FIELD_ENGINEER: [
    'knowledge:view',
    'knowledge:create',
    'inspection:create',
    'inspection:view',
    'inspection:sign',
    'booking:create',
  ],
  PROJECT_MANAGER: [
    'knowledge:view',
    'knowledge:create',
    'knowledge:reuse',
    'booking:create',
    'booking:manage',
    'project:manage',
    'inspection:view',
    'report:executive',
  ],
  KNOWLEDGE_AUTHOR: [
    'knowledge:view',
    'knowledge:create',
    'knowledge:edit',
    'knowledge:reuse',
  ],
  REVIEWER: [
    'knowledge:view',
    'knowledge:review',
    'inspection:view',
  ],
  KNOWLEDGE_STEWARD: [
    'knowledge:view',
    'knowledge:create',
    'knowledge:edit',
    'knowledge:review',
    'knowledge:publish',
    'knowledge:reuse',
    'knowledge:curate',
    'knowledge:withdraw',
    'report:executive',
  ],
  SPECIALIST: [
    'knowledge:view',
    'knowledge:review',
    'inspection:sign',
    'booking:view',
    'booking:accept',
    'specialist:maintain',
  ],
  PARTNER_USER: [
    'knowledge:view',
    'knowledge:withdraw',
    'booking:view',
  ],
  CLIENT_REPRESENTATIVE: [
    'knowledge:view',
    'inspection:view',
    'inspection:sign',
    'client:authorise',
  ],
  SECURITY_ADMINISTRATOR: [
    'knowledge:view',
    'identity:inspect',
    'identity:suspend',
    'audit:read',
  ],
  DIRECTOR: [
    'knowledge:view',
    'knowledge:reuse',
    'project:view',
    'booking:view',
    'inspection:view',
    'report:executive',
  ],
});

// Roles with oversight of other people or every project cannot be self-assigned at sign-up.
const PRIVILEGED_ROLES = ['SECURITY_ADMINISTRATOR', 'DIRECTOR'];
const SIGNUP_ROLES = Object.freeze(
  Object.keys(ROLE_PERMISSION_MAP).filter((code) => !PRIVILEGED_ROLES.includes(code)),
);

function getPermissionsForRoles(roleCodes = []) {
  const perms = new Set();
  for (const code of roleCodes) {
    const rolePerms = ROLE_PERMISSION_MAP[code];
    if (Array.isArray(rolePerms)) {
      for (const perm of rolePerms) {
        perms.add(perm);
      }
    }
  }
  return Array.from(perms).sort();
}

function hasAnyPermission(roleCodes, requiredPermissions = []) {
  const effective = new Set(getPermissionsForRoles(roleCodes));
  return requiredPermissions.some((perm) => effective.has(perm));
}

module.exports = {
  ROLE_PERMISSION_MAP,
  SIGNUP_ROLES,
  getPermissionsForRoles,
  hasAnyPermission,
};
