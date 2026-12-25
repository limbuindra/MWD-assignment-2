const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const { createApiRouter } = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');
const { createAuditService } = require('./modules/audit/audit.service');
const { createAuthService } = require('./modules/auth/auth.service');
const { createIdentityService } = require('./modules/identity/identity.service');
const { createDefaultAuthorityRegistry } = require('./modules/identity/adapters');

function createApp(overrides = {}) {
  const app = express();

  const auditService = overrides.auditService || createAuditService(overrides.auditRepository);
  const identityRepository =
    overrides.identityRepository || require('./modules/identity/identity.repository');
  const authRepository = overrides.authRepository || require('./modules/auth/auth.repository');
  const authorityRegistry =
    overrides.authorityRegistry || createDefaultAuthorityRegistry(identityRepository);

  const authService =
    overrides.authService ||
    createAuthService({
      authRepository,
      identityRepository,
      auditService,
      tokenSigner: overrides.tokenSigner,
    });

  const identityService =
    overrides.identityService ||
    createIdentityService({
      identityRepository,
      authorityRegistry,
      auditService,
      resourceCatalog: overrides.resourceCatalog,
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
      identityService,
      auditService,
      checkDb: overrides.checkDb,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
