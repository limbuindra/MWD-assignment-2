const { Router } = require('express');
const { createHealthRouter } = require('../modules/health/health.routes');
const { createAuthRouter } = require('../modules/auth/auth.routes');
const { createRolesRouter } = require('../modules/roles/roles.routes');
const { createIdentityRouter } = require('../modules/identity/identity.routes');
const { createAuditRouter } = require('../modules/audit/audit.routes');
const { createKnowledgeRouter } = require('../modules/knowledge/knowledge.routes');
const {
  createSpecialistsRouter,
  createBookingsRouter,
} = require('../modules/bookings/bookings.routes');
const { createInspectionsRouter } = require('../modules/inspections/inspections.routes');
const { createEvidenceRouter } = require('../modules/evidence/evidence.routes');
const { createAccessGuard } = require('../modules/identity/accessGuard');
const { createReportsRouter } = require('../modules/reports/reports.routes');

function createApiRouter({ authService, identityService, auditService, checkDb }) {
  const router = Router();
  const guard = createAccessGuard(identityService);

  router.use('/health', createHealthRouter(checkDb));
  router.use('/auth', createAuthRouter(authService));
  router.use('/roles', createRolesRouter());
  router.use('/identity', createIdentityRouter(identityService));
  router.use('/audit', createAuditRouter(auditService));
  router.use('/knowledge', createKnowledgeRouter(auditService, guard));
  router.use('/specialists', createSpecialistsRouter(auditService, guard));
  router.use('/bookings', createBookingsRouter(auditService, guard));
  router.use('/inspections', createInspectionsRouter(auditService, guard));
  router.use('/evidence', createEvidenceRouter(guard));
  router.use('/reports', createReportsRouter(auditService));

  return router;
}

module.exports = { createApiRouter };
