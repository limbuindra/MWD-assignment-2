const { Router } = require('express');
const { createHealthRouter } = require('../modules/health/health.routes');
const { createAuthRouter } = require('../modules/auth/auth.routes');

function createApiRouter({ authService, checkDb }) {
  const router = Router();

  router.use('/health', createHealthRouter(checkDb));
  router.use('/auth', createAuthRouter(authService));

  return router;
}

module.exports = { createApiRouter };
