const { Router } = require('express');
const { z } = require('zod');
const { all } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');
const { listReports, monthPeriod, releaseReport } = require('./reports.model');

const createReportSchema = z.object({
  body: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use the form YYYY-MM') }),
  query: z.any().optional(),
  params: z.any().optional(),
});

function createReportsRouter(auditService) {
  const router = Router();

  router.get('/', requireAuth, requirePermission('report:executive'), (_req, res) => {
    const items = listReports();
    return res.status(200).json({ totalCount: items.length, items });
  });

  router.post(
    '/',
    requireAuth,
    requirePermission('report:executive'),
    validate(createReportSchema),
    async (req, res, next) => {
      const { month } = req.validated.body;
      // A month still in progress would change between two readings (A20).
      if (new Date(monthPeriod(month).end).getTime() > Date.now()) {
        return next(ApiError.badRequest('A report can be released once its month has ended'));
      }
      const { report, created } = releaseReport(month, req.user.sub);
      await auditService.record({
        eventType: created ? 'REPORT_RELEASED' : 'REPORT_VIEWED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `report:${report.id}`,
        metadata: { month },
      });
      return res.status(created ? 201 : 200).json({ report });
    },
  );

  router.get('/retention-policies', requireAuth, requirePermission('report:executive', 'audit:read'), (_req, res) => {
    const policies = all('SELECT * FROM retention_policies ORDER BY retention_years DESC').map(
      (p) => ({
        id: p.id,
        recordType: p.record_type,
        retentionYears: p.retention_years,
        description: p.description,
        autoDeleteEnabled: Boolean(p.auto_delete_enabled),
        updatedAt: p.updated_at,
      }),
    );

    return res.status(200).json({
      automatedDeletionJobs: false,
      policies,
    });
  });

  return router;
}

module.exports = { createReportsRouter };
