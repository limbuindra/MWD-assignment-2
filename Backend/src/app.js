const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const { createApiRouter } = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');
const { createAuthService } = require('./modules/auth/auth.service');

function createApp(overrides = {}) {
  const app = express();

  const authRepository = overrides.authRepository || require('./modules/auth/auth.repository');
  const authService =
    overrides.authService ||
    createAuthService({
      authRepository,
      tokenSigner: overrides.tokenSigner,
    });

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json());

  app.use(
    '/api',
    createApiRouter({
      authService,
      checkDb: overrides.checkDb,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
