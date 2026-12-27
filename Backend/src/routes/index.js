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
const { createReportsRouter } = require('../modules/reports/reports.routes');

function createApiRouter({ authService, identityService, auditService, checkDb }) {
  const router = Router();

  router.use('/health', createHealthRouter(checkDb));
  router.use('/auth', createAuthRouter(authService));
  router.use('/roles', createRolesRouter());
  router.use('/identity', createIdentityRouter(identityService));
  router.use('/audit', createAuditRouter(auditService));
  router.use('/knowledge', createKnowledgeRouter(auditService));
  router.use('/specialists', createSpecialistsRouter());
  router.use('/bookings', createBookingsRouter(auditService));
  router.use('/inspections', createInspectionsRouter(auditService));
  router.use('/evidence', createEvidenceRouter());
  router.use('/reports', createReportsRouter());

  return router;
}

module.exports = { createApiRouter };
