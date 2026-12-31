const { Router } = require('express');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');
const {
  accessCheckSchema,
  verifyAuthoritySchema,
  suspendSchema,
  isolatedResourcesSchema,
  liftSuspensionSchema,
  setAuthoritySchema,
  setAffiliationSchema,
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

  router.get('/scopes', requireAuth, controller.myScopes);
  router.get('/offices', requireAuth, controller.offices);
  // Client relationships are confidential, so only access administrators see the full list (A21).
  router.get('/directory', requireAuth, requirePermission('identity:inspect'), controller.directory);
  router.put(
    '/users/:id/affiliation',
    requireAuth,
    requirePermission('identity:suspend'),
    validate(setAffiliationSchema),
    controller.setAffiliation,
  );
  router.get('/users', requireAuth, requirePermission('identity:inspect'), controller.listUsers);
  router.post(
    '/suspensions/:id/lift',
    requireAuth,
    requirePermission('identity:suspend'),
    validate(liftSuspensionSchema),
    controller.liftSuspension,
  );
  router.put(
    '/users/:id/authority',
    requireAuth,
    requirePermission('identity:suspend'),
    validate(setAuthoritySchema),
    controller.setAuthority,
  );

  return router;
}

module.exports = { createIdentityRouter };
