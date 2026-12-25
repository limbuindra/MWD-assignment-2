const { Router } = require('express');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');
const {
  accessCheckSchema,
  verifyAuthoritySchema,
  suspendSchema,
  isolatedResourcesSchema,
} = require('./identity.schema');
const { createIdentityController } = require('./identity.controller');

function createIdentityRouter(identityService) {
  const router = Router();
  const controller = createIdentityController(identityService);

  router.get('/access-check', requireAuth, validate(accessCheckSchema), controller.accessCheck);
  router.get('/resources', requireAuth, validate(isolatedResourcesSchema), controller.listResources);
  router.post(
    '/authority/verify',
    requireAuth,
    validate(verifyAuthoritySchema),
    controller.verifyAuthority,
  );
  router.post(
    '/suspend',
    requireAuth,
    requirePermission('identity:suspend'),
    validate(suspendSchema),
    controller.suspend,
  );

  return router;
}

module.exports = { createIdentityRouter };
