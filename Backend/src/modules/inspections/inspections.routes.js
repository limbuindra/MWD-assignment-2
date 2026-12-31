const crypto = require('node:crypto');
const { Router } = require('express');
const { z } = require('zod');
const { all, get, run, transaction } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');

function hashPayload(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

const INSPECTION_NOT_FOUND = 'Inspection not found';

/** A conflict is resolved once a consolidated record cites the revision (A19). */
const UNRESOLVED_CONFLICT = `
  r.conflict_flag = 1 AND NOT EXISTS (
    SELECT 1 FROM consolidated_records c, json_each(c.source_revision_ids) j
    WHERE c.inspection_id = r.inspection_id AND j.value = r.id
  )`;

function countUnresolvedConflicts(inspectionId) {
  return Number(
    get(
      `SELECT COUNT(*) AS count FROM inspection_revisions r
       WHERE r.inspection_id = ? AND ${UNRESOLVED_CONFLICT}`,
      [inspectionId],
    ).count,
  );
}

function parseJson(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Keeps a conflicting submission as its own revision; nothing is merged automatically. */
function insertConflictRevision(submission) {
  run(
    `INSERT INTO inspection_revisions (id, inspection_id, author_id, revision_data, reason, conflict_flag)
     VALUES (?, ?, ?, ?, ?, 1)`,
    [
      crypto.randomUUID(),
      submission.inspection_id,
      submission.submitted_by,
      JSON.stringify({
        submissionId: submission.submission_id,
        ...parseJson(submission.payload_json, {}),
      }),
      'Submitted from the same base as another record',
    ],
  );
}

const createInspectionSchema = z.object({
  body: z.object({
    title: z.string().trim().min(2).max(200),
    projectId: z.string().trim().max(64).optional(),
    clientId: z.string().trim().max(64).optional(),
    guidanceVersionId: z.string().trim().optional(),
    findings: z.string().trim().max(4000).default(''),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const submissionSchema = z.object({
  body: z.object({
    submissionId: z.string().trim().min(1).max(128),
    payload: z.record(z.string(), z.any()),
    // The latest submission the engineer had seen; null when they had seen none.
    baseSubmissionId: z.string().trim().max(128).nullable().optional(),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const revisionSchema = z.object({
  body: z.object({
    revisionData: z.record(z.string(), z.any()),
    reason: z.string().trim().max(500).default('Offline revision'),
    conflictFlag: z.boolean().default(true),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const consolidateSchema = z.object({
  body: z.object({
    summary: z.string().trim().min(3).max(1000),
    mergedData: z.record(z.string(), z.any()).default({}),
    sourceRevisionIds: z.array(z.string().trim().min(1)).min(2, 'Select at least two revisions'),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

function createInspectionsRouter(auditService, guard) {
  const router = Router();

  router.get('/', requireAuth, requirePermission('inspection:view'), async (req, res) => {
    const rows = all(
      `SELECT i.*, u.full_name AS inspector_name,
              kr.title AS guidance_title, kv.version_number AS guidance_version_number,
              (SELECT COUNT(*) FROM inspection_revisions r
                 WHERE r.inspection_id = i.id AND ${UNRESOLVED_CONFLICT}) AS conflict_count,
              (SELECT COUNT(*) FROM inspection_submissions s
                 WHERE s.inspection_id = i.id AND s.sync_status = 'HOLD_REVIEW') AS held_count
       FROM inspections i
       LEFT JOIN users u ON u.id = i.inspector_id
       LEFT JOIN knowledge_versions kv ON kv.id = i.guidance_version_id
       LEFT JOIN knowledge_resources kr ON kr.id = kv.resource_id
       ORDER BY i.updated_at DESC, i.rowid DESC`,
    );
    const items = await guard.filterVisible(req, rows);
    return res.status(200).json({ totalCount: items.length, items });
  });

  router.get('/conflicts', requireAuth, requirePermission('inspection:view'), async (req, res) => {
    const conflictRows = all(
      `SELECT r.*, i.title AS inspection_title, i.status AS inspection_status, i.project_id, i.client_id
       FROM inspection_revisions r
       JOIN inspections i ON i.id = r.inspection_id
       WHERE ${UNRESOLVED_CONFLICT}
       ORDER BY r.created_at DESC`,
    );
    const pendingRows = all(
      `SELECT s.*, i.title AS inspection_title, i.project_id, i.client_id
       FROM inspection_submissions s
       JOIN inspections i ON i.id = s.inspection_id
       WHERE s.sync_status IN ('CONFLICT', 'HOLD_REVIEW')
       ORDER BY s.created_at DESC`,
    );
    const conflicts = await guard.filterVisible(req, conflictRows);
    const pendingSubmissions = await guard.filterVisible(req, pendingRows);

    return res.status(200).json({
      totalConflicts: conflicts.length,
      conflicts,
      pendingSubmissions,
    });
  });

  router.get('/:id', requireAuth, requirePermission('inspection:view'), async (req, res) => {
    const inspection = get(
      `SELECT i.*, u.full_name AS inspector_name, su.full_name AS signed_by_name
       FROM inspections i
       LEFT JOIN users u ON u.id = i.inspector_id
       LEFT JOIN users su ON su.id = i.signed_by
       WHERE i.id = ?`,
      [req.params.id],
    );
    await guard.assertVisible(req, inspection, INSPECTION_NOT_FOUND);

    const guidance = inspection.guidance_version_id
      ? get(
          `SELECT v.id, v.resource_id, v.version_number, v.content, v.content_hash, v.status,
                  v.is_current_effective, r.title
           FROM knowledge_versions v
           JOIN knowledge_resources r ON r.id = v.resource_id
           WHERE v.id = ?`,
          [inspection.guidance_version_id],
        )
      : null;
    const submissions = all(
      `SELECT s.*, u.full_name AS submitted_by_name
       FROM inspection_submissions s
       LEFT JOIN users u ON u.id = s.submitted_by
       WHERE s.inspection_id = ? ORDER BY s.rowid ASC`,
      [inspection.id],
    ).map(({ payload_json: raw, ...s }) => ({ ...s, payload: parseJson(raw, {}) }));
    const revisions = all(
      `SELECT r.*, u.full_name AS author_name, (${UNRESOLVED_CONFLICT}) AS unresolved
       FROM inspection_revisions r
       LEFT JOIN users u ON u.id = r.author_id
       WHERE r.inspection_id = ? ORDER BY r.rowid ASC`,
      [inspection.id],
    ).map((r) => ({
      ...r,
      revision_data: parseJson(r.revision_data, {}),
      unresolved: Boolean(r.unresolved),
    }));
    const consolidatedRecords = all(
      `SELECT c.*, u.full_name AS consolidated_by_name
       FROM consolidated_records c
       LEFT JOIN users u ON u.id = c.consolidated_by
       WHERE c.inspection_id = ? ORDER BY c.rowid ASC`,
      [inspection.id],
    ).map((c) => ({
      ...c,
      merged_data: parseJson(c.merged_data, {}),
      source_revision_ids: parseJson(c.source_revision_ids, []),
    }));

    return res.status(200).json({
      inspection,
      guidance: guidance && {
        ...guidance,
        is_current_effective: Boolean(guidance.is_current_effective),
      },
      submissions,
      revisions,
      consolidatedRecords,
      unresolvedConflicts: revisions.filter((r) => r.unresolved).length,
    });
  });

  router.post(
    '/',
    requireAuth,
    requirePermission('inspection:create'),
    validate(createInspectionSchema),
    async (req, res, next) => {
      const { title, projectId = null, clientId = null, guidanceVersionId = null, findings } =
        req.validated.body;
      await guard.assertScope(req, { project_id: projectId, client_id: clientId });

      let guidanceHash = null;
      if (guidanceVersionId) {
        const version = get(
          `SELECT v.id, v.content_hash, v.status, r.project_id, r.client_id
           FROM knowledge_versions v
           JOIN knowledge_resources r ON r.id = v.resource_id
           WHERE v.id = ?`,
          [guidanceVersionId],
        );
        await guard.assertVisible(req, version, 'Guidance version not found');
        if (version.status !== 'PUBLISHED') {
          return next(ApiError.badRequest('Inspections must follow published guidance'));
        }
        guidanceHash = version.content_hash;
      }

      const id = crypto.randomUUID();
      run(
        `INSERT INTO inspections (id, title, project_id, client_id, inspector_id, guidance_version_id, guidance_content_hash, status, findings)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)`,
        [id, title, projectId, clientId, req.user.sub, guidanceVersionId, guidanceHash, findings],
      );

      const inspection = get('SELECT * FROM inspections WHERE id = ?', [id]);
      await auditService.record({
        eventType: 'INSPECTION_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `inspection:${id}`,
        metadata: { title, guidanceVersionId, guidanceHash },
      });

      return res.status(201).json({ inspection });
    },
  );

  router.post(
    '/:id/submissions',
    requireAuth,
    requirePermission('inspection:create'),
    validate(submissionSchema),
    async (req, res, next) => {
      const inspection = get('SELECT * FROM inspections WHERE id = ?', [req.params.id]);
      if (!inspection) return next(ApiError.notFound(INSPECTION_NOT_FOUND));

      // Work recorded before a suspension is held for review rather than lost (A02).
      const access = await guard.evaluate(req, inspection);
      const onlySuspended =
        access.blockedBySuspension &&
        access.conditions.every(
          (c) => !c.required || c.passed || /^NO_ACTIVE_.*SUSPENSION$/.test(c.code),
        );
      if (!onlySuspended) await guard.assertVisible(req, inspection, INSPECTION_NOT_FOUND);

      const { submissionId, payload, baseSubmissionId } = req.validated.body;
      const payloadHash = hashPayload(payload);

      // A18: Idempotent submission handling
      const existing = get('SELECT * FROM inspection_submissions WHERE submission_id = ?', [
        submissionId,
      ]);
      if (existing) {
        const sameOrigin =
          existing.inspection_id === inspection.id && existing.submitted_by === req.user.sub;
        if (sameOrigin && existing.payload_hash === payloadHash) {
          return res.status(200).json({
            idempotentReplay: true,
            submission: existing,
          });
        }
        return next(
          ApiError.conflict(
            'Duplicate submission_id with modified payload detected (A18 idempotency conflict)',
          ),
        );
      }

      if (inspection.status === 'SIGNED') {
        return next(ApiError.conflict('Signed inspections are immutable (FR10)'));
      }

      const id = crypto.randomUUID();
      const syncStatus = transaction(() => {
        const latest = get(
          `SELECT * FROM inspection_submissions
           WHERE inspection_id = ? AND sync_status != 'HOLD_REVIEW'
           ORDER BY rowid DESC LIMIT 1`,
          [inspection.id],
        );
        const staleBase =
          latest && baseSubmissionId !== undefined && latest.submission_id !== baseSubmissionId;
        let status = 'SYNCED';
        if (onlySuspended) status = 'HOLD_REVIEW';
        else if (staleBase) status = 'CONFLICT';

        run(
          `INSERT INTO inspection_submissions (id, inspection_id, submission_id, payload_json, payload_hash, sync_status, submitted_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, inspection.id, submissionId, JSON.stringify(payload), payloadHash, status, req.user.sub],
        );
        if (status === 'CONFLICT') {
          if (latest && latest.sync_status !== 'CONFLICT') {
            run(`UPDATE inspection_submissions SET sync_status = 'CONFLICT' WHERE id = ?`, [latest.id]);
            insertConflictRevision(latest);
          }
          insertConflictRevision(get('SELECT * FROM inspection_submissions WHERE id = ?', [id]));
        }
        if (status !== 'HOLD_REVIEW') {
          run(
            `UPDATE inspections SET status = 'SUBMITTED', updated_at = datetime('now') WHERE id = ?`,
            [inspection.id],
          );
        }
        return status;
      });

      const submission = get('SELECT * FROM inspection_submissions WHERE id = ?', [id]);
      await auditService.record({
        eventType: 'INSPECTION_SUBMITTED',
        actorUserId: req.user.sub,
        outcome: syncStatus === 'HOLD_REVIEW' ? 'DENY' : 'SUCCESS',
        resource: `inspection:${inspection.id}`,
        metadata: { submissionId, payloadHash, syncStatus },
      });

      return res.status(201).json({ idempotentReplay: false, submission });
    },
  );

  router.post(
    '/:id/sign',
    requireAuth,
    requirePermission('inspection:sign'),
    async (req, res, next) => {
      const inspection = get('SELECT * FROM inspections WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, inspection, INSPECTION_NOT_FOUND);
      if (inspection.status === 'SIGNED') {
        return next(ApiError.conflict('Inspection is already signed and immutable (FR10)'));
      }

      if (inspection.status !== 'SUBMITTED') {
        return next(ApiError.conflict('Submit a record before signing this inspection'));
      }
      if (countUnresolvedConflicts(inspection.id) > 0) {
        return next(ApiError.conflict('Consolidate the conflicting revisions before signing'));
      }
      const held = get(
        `SELECT id FROM inspection_submissions WHERE inspection_id = ? AND sync_status = 'HOLD_REVIEW' LIMIT 1`,
        [inspection.id],
      );
      if (held) return next(ApiError.conflict('A held submission must be reviewed before signing'));

      const signedContentHash = hashPayload(
        all(
          `SELECT submission_id, payload_hash FROM inspection_submissions
           WHERE inspection_id = ? ORDER BY rowid ASC`,
          [inspection.id],
        ),
      );
      const signedAt = new Date().toISOString();
      run(
        `UPDATE inspections
         SET status = 'SIGNED', signed_by = ?, signed_at = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [req.user.sub, signedAt, inspection.id],
      );

      const updated = get('SELECT * FROM inspections WHERE id = ?', [inspection.id]);
      await auditService.record({
        eventType: 'INSPECTION_SIGNED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `inspection:${inspection.id}`,
        metadata: { signedAt, signedContentHash, guidanceContentHash: inspection.guidance_content_hash },
      });

      return res.status(200).json({ inspection: updated });
    },
  );

  router.post(
    '/:id/revisions',
    requireAuth,
    requirePermission('inspection:create'),
    validate(revisionSchema),
    async (req, res, next) => {
      const inspection = get('SELECT * FROM inspections WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, inspection, INSPECTION_NOT_FOUND);

      const { revisionData, reason, conflictFlag } = req.validated.body;
      const id = crypto.randomUUID();
      run(
        `INSERT INTO inspection_revisions (id, inspection_id, author_id, revision_data, reason, conflict_flag)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, inspection.id, req.user.sub, JSON.stringify(revisionData), reason, conflictFlag ? 1 : 0],
      );

      const revision = get('SELECT * FROM inspection_revisions WHERE id = ?', [id]);
      await auditService.record({
        eventType: 'INSPECTION_REVISION_RECORDED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `inspection:${inspection.id}`,
        metadata: { revisionId: id, conflictFlag, reason },
      });

      return res.status(201).json({ revision });
    },
  );

  router.post(
    '/:id/consolidate',
    requireAuth,
    requirePermission('project:manage'),
    validate(consolidateSchema),
    async (req, res, next) => {
      const inspection = get('SELECT * FROM inspections WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, inspection, INSPECTION_NOT_FOUND);

      const { summary, mergedData } = req.validated.body;
      const sourceRevisionIds = [...new Set(req.validated.body.sourceRevisionIds)];
      const known = new Set(
        all('SELECT id FROM inspection_revisions WHERE inspection_id = ?', [inspection.id]).map(
          (r) => r.id,
        ),
      );
      if (sourceRevisionIds.length < 2 || !sourceRevisionIds.every((rid) => known.has(rid))) {
        return next(ApiError.badRequest('Select at least two revisions of this inspection'));
      }

      const id = crypto.randomUUID();
      transaction(() => {
        // A19: Consolidation creates a separate record without overwriting revisions
        run(
          `INSERT INTO consolidated_records (id, inspection_id, consolidated_by, summary, merged_data, source_revision_ids)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            id,
            inspection.id,
            req.user.sub,
            summary,
            JSON.stringify(mergedData),
            JSON.stringify(sourceRevisionIds),
          ],
        );
        if (countUnresolvedConflicts(inspection.id) === 0) {
          run(
            `UPDATE inspection_submissions SET sync_status = 'SYNCED'
             WHERE inspection_id = ? AND sync_status = 'CONFLICT'`,
            [inspection.id],
          );
        }
      });

      const consolidated = get('SELECT * FROM consolidated_records WHERE id = ?', [id]);
      await auditService.record({
        eventType: 'INSPECTION_CONSOLIDATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `inspection:${inspection.id}`,
        metadata: { consolidatedId: id, sourceRevisionCount: sourceRevisionIds.length },
      });

      return res.status(201).json({ consolidatedRecord: consolidated });
    },
  );

  router.post(
    '/submissions/:submissionRowId/release',
    requireAuth,
    requirePermission('project:manage', 'identity:suspend'),
    async (req, res, next) => {
      const submission = get('SELECT * FROM inspection_submissions WHERE id = ?', [
        req.params.submissionRowId,
      ]);
      const inspection =
        submission && get('SELECT * FROM inspections WHERE id = ?', [submission.inspection_id]);
      await guard.assertVisible(req, inspection, 'Submission not found');
      if (submission.submitted_by === req.user.sub) {
        return next(ApiError.forbidden('You cannot release your own submission'));
      }
      if (submission.sync_status !== 'HOLD_REVIEW') {
        return next(ApiError.conflict('This submission is not on hold'));
      }

      transaction(() => {
        run(`UPDATE inspection_submissions SET sync_status = 'SYNCED' WHERE id = ?`, [submission.id]);
        run(
          `UPDATE inspections SET status = 'SUBMITTED', updated_at = datetime('now')
           WHERE id = ? AND status = 'DRAFT'`,
          [inspection.id],
        );
      });
      await auditService.record({
        eventType: 'INSPECTION_SUBMISSION_RELEASED',
        actorUserId: req.user.sub,
        subjectUserId: submission.submitted_by,
        outcome: 'SUCCESS',
        resource: `inspection:${inspection.id}`,
        metadata: { submissionId: submission.submission_id },
      });
      return res.status(200).json({ released: true });
    },
  );

  return router;
}

module.exports = { createInspectionsRouter };
