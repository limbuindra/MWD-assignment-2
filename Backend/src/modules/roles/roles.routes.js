const { Router } = require('express');
const { requireAuth, requireRole } = require('../../middleware/auth.middleware');
const { ROLE_POLICIES, userHasAnyRole } = require('./rolePolicy');

function createRolesRouter() {
  const router = Router();

  // Returns current user's roles and which role-protected endpoints they can access
  router.get('/me', requireAuth, (req, res) => {
    const userRoles = Array.isArray(req.user.roles) ? req.user.roles : [];
    const access = ROLE_POLICIES.map((policy) => ({
      key: policy.key,
      roleName: policy.roleName,
      path: policy.path,
      description: policy.description,
      allowedRoles: policy.allowedRoles,
      allowed: userHasAnyRole(userRoles, policy.allowedRoles),
    }));

    return res.status(200).json({
      user: {
        id: req.user.sub,
        email: req.user.email,
        roles: userRoles,
      },
      access,
    });
  });

  // Register a dedicated RBAC-protected endpoint for every role
  for (const policy of ROLE_POLICIES) {
    router.get(`/${policy.key}`, requireAuth, requireRole(...policy.allowedRoles), (req, res) => {
      return res.status(200).json({
        allowed: true,
        area: policy.roleName,
        description: policy.description,
        requiredRoles: policy.allowedRoles,
        user: {
          id: req.user.sub,
          email: req.user.email,
          roles: req.user.roles,
        },
        message: `Access granted to ${policy.roleName} workspace.`,
      });
    });
  }

  return router;
}

module.exports = { createRolesRouter };
