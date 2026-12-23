const { Router } = require('express');
const validate = require('../../middleware/validate.middleware');
const { requireAuth } = require('../../middleware/auth.middleware');
const { loginSchema } = require('./auth.schema');
const { createAuthController } = require('./auth.controller');

function createAuthRouter(authService) {
  const router = Router();
  const controller = createAuthController(authService);

  router.post('/login', validate(loginSchema), controller.login);
  router.get('/me', requireAuth, controller.me);

  return router;
}

module.exports = { createAuthRouter };
