const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  ROLE_PERMISSION_MAP,
  getPermissionsForRoles,
  hasAnyPermission,
} = require('../src/config/permissions');
const { ROLE_POLICIES, userHasAnyRole } = require('../src/modules/roles/rolePolicy');

describe('Roles and Permissions', () => {
  it('defines all 10 roles in ROLE_PERMISSION_MAP and ROLE_POLICIES', () => {
    assert.equal(Object.keys(ROLE_PERMISSION_MAP).length, 10);
    assert.equal(ROLE_POLICIES.length, 10);
  });

  it('returns sorted permissions for a role and ignores unknown roles', () => {
    const perms = getPermissionsForRoles(['REVIEWER', 'UNKNOWN_ROLE']);
    assert.deepEqual(perms, [
      'inspection:view',
      'knowledge:review',
      'knowledge:view',
    ]);
  });

  it('checks permissions with hasAnyPermission', () => {
    assert.equal(hasAnyPermission(['FIELD_ENGINEER'], ['inspection:create']), true);
    assert.equal(hasAnyPermission(['FIELD_ENGINEER'], ['audit:read']), false);
    assert.equal(hasAnyPermission(['SECURITY_ADMINISTRATOR'], ['audit:read']), true);
  });

  it('checks role membership with userHasAnyRole', () => {
    assert.equal(userHasAnyRole(['REVIEWER'], ['REVIEWER', 'DIRECTOR']), true);
    assert.equal(userHasAnyRole(['FIELD_ENGINEER'], ['DIRECTOR']), false);
    assert.equal(userHasAnyRole(null, ['DIRECTOR']), false);
  });
});