const { Router } = require('express');
const validate = require('../../middleware/validate.middleware');
const { requireAuth } = require('../../middleware/auth.middleware');
const { loginSchema, signupSchema } = require('./auth.schema');
const { createAuthController } = require('./auth.controller');

function createAuthRouter(authService) {
  const router = Router();
  const controller = createAuthController(authService);

  router.get('/roles', controller.roles);
  router.post('/register', validate(signupSchema), controller.signup);
  router.post('/signup', validate(signupSchema), controller.signup);
  router.post('/login', validate(loginSchema), controller.login);
  router.get('/me', requireAuth, controller.me);

  return router;
}

module.exports = { createAuthRouter };
