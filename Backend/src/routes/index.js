const { Router } = require('express');
const { createHealthRouter } = require('../modules/health/health.routes');
const { createAuthRouter } = require('../modules/auth/auth.routes');
const { createRolesRouter } = require('../modules/roles/roles.routes');
const { createIdentityRouter } = require('../modules/identity/identity.routes');
const { createAuditRouter } = require('../modules/audit/audit.routes');

function createApiRouter({ authService, identityService, auditService, checkDb }) {
  const router = Router();

  router.use('/health', createHealthRouter(checkDb));
  router.use('/auth', createAuthRouter(authService));
  router.use('/roles', createRolesRouter());
  router.use('/identity', createIdentityRouter(identityService));
  router.use('/audit', createAuditRouter(auditService));

  return router;
}

module.exports = { createApiRouter };
