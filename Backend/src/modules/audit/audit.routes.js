const { Router } = require('express');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');
const { listAuditLogsSchema } = require('./audit.schema');
const { createAuditController } = require('./audit.controller');

function createAuditRouter(auditService) {
  const router = Router();
  const controller = createAuditController(auditService);

  router.get(
    '/logs',
    requireAuth,
    requirePermission('audit:read'),
    validate(listAuditLogsSchema),
    controller.listLogs,
  );

  return router;
}

module.exports = { createAuditRouter };
