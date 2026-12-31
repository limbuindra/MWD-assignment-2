const { Router } = require('express');
const { all, get } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const { hasAnyPermission } = require('../../config/permissions');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');

function createEvidenceRouter(guard) {
  const router = Router();

  router.get(
    '/inspection/:id',
    requireAuth,
    requirePermission('inspection:view', 'audit:read'),
    async (req, res) => {
      const inspection = get('SELECT * FROM inspections WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, inspection, 'Inspection not found');

      const missingEvidence = [];
      let guidanceVersion = null;
      if (inspection.guidance_version_id) {
        guidanceVersion = get(
          `SELECT id, resource_id, version_number, content_hash, status, effective_date, published_at
           FROM knowledge_versions WHERE id = ?`,
          [inspection.guidance_version_id],
        );
        if (!guidanceVersion) {
          missingEvidence.push('guidance_version_unavailable');
        }
      } else {
        missingEvidence.push('guidance_version_not_linked');
      }

      const submissions = all(
        `SELECT id, submission_id, payload_hash, sync_status, submitted_by, created_at
         FROM inspection_submissions WHERE inspection_id = ? ORDER BY created_at ASC`,
        [inspection.id],
      );
      const revisions = all(
        `SELECT id, author_id, reason, conflict_flag, created_at
         FROM inspection_revisions WHERE inspection_id = ? ORDER BY created_at ASC`,
        [inspection.id],
      );
      const consolidatedRecords = all(
        `SELECT id, consolidated_by, summary, source_revision_ids, created_at
         FROM consolidated_records WHERE inspection_id = ? ORDER BY created_at ASC`,
        [inspection.id],
      );
      const auditEvents = all(
        `SELECT id, event_type, actor_user_id, outcome, resource, created_at
         FROM audit_log WHERE resource = ? ORDER BY created_at ASC`,
        [`inspection:${inspection.id}`],
      );

      if (auditEvents.length === 0) {
        missingEvidence.push('audit_trail_incomplete');
      }

      return res.status(200).json({
        readOnly: true,
        bundleType: 'INSPECTION_HISTORICAL_EVIDENCE',
        inspection: {
          id: inspection.id,
          title: inspection.title,
          status: inspection.status,
          projectId: inspection.project_id,
          clientId: inspection.client_id,
          guidanceContentHash: inspection.guidance_content_hash,
          signedBy: inspection.signed_by,
          signedAt: inspection.signed_at,
          createdAt: inspection.created_at,
        },
        guidanceVersion,
        submissions,
        revisions,
        consolidatedRecords,
        auditEvents,
        missingEvidence,
      });
    },
  );

  router.get('/decision/:id', requireAuth, (req, res, next) => {
    const decision = get('SELECT * FROM audit_log WHERE id = ?', [req.params.id]);
    const mayRead =
      hasAnyPermission(req.user.roles || [], ['audit:read']) ||
      decision?.subject_user_id === req.user.sub;
    if (!decision || !mayRead) {
      return next(ApiError.notFound('Audit decision record not found'));
    }

    let metadata = {};
    try {
      metadata = JSON.parse(decision.metadata || '{}');
    } catch {
      metadata = {};
    }

    const missingEvidence = [];
    let authorityStatements = [];
    if (decision.subject_user_id) {
      authorityStatements = all(
        `SELECT id, source, project_id, client_id, status, can_view, can_reuse, valid_from, expires_at
         FROM authority_statements
         WHERE user_id = ?
         ORDER BY updated_at DESC`,
        [decision.subject_user_id],
      );
      if (authorityStatements.length === 0) {
        missingEvidence.push('authority_statements_missing');
      }
    } else {
      missingEvidence.push('subject_user_not_recorded');
    }

    return res.status(200).json({
      readOnly: true,
      bundleType: 'DECISION_HISTORICAL_EVIDENCE',
      decision: {
        id: decision.id,
        eventType: decision.event_type,
        outcome: decision.outcome,
        resource: decision.resource,
        createdAt: decision.created_at,
        metadata,
      },
      authorityStatements,
      missingEvidence,
    });
  });

  return router;
}

module.exports = { createEvidenceRouter };
