const crypto = require('node:crypto');
const { Router } = require('express');
const { z } = require('zod');
const { all, get, run, transaction } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');

function hashContent(content) {
  return crypto.createHash('sha256').update(String(content), 'utf8').digest('hex');
}

const PROHIBITED_EXCEPTION_SCOPES = ['certification', 'suspension', 'confidentiality', 'client_auth'];

const listResourcesSchema = z.object({
  query: z.object({
    query: z.string().trim().optional(),
    type: z.string().trim().optional(),
  }),
  body: z.any().optional(),
  params: z.any().optional(),
});

const createResourceSchema = z.object({
  body: z.object({
    title: z.string().trim().min(2).max(200),
    type: z.string().trim().min(2).max(64).default('guidance'),
    projectId: z.string().trim().max(64).optional(),
    clientId: z.string().trim().max(64).optional(),
    variant: z.string().trim().min(1).max(64).default('default'),
    description: z.string().trim().max(1000).default(''),
    initialContent: z.string().min(1).optional(),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const createVersionSchema = z.object({
  body: z.object({
    content: z.string().min(1),
    parentVersionId: z.string().trim().optional(),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const reviewSchema = z.object({
  body: z.object({
    decision: z.enum(['APPROVE', 'REJECT']),
    comments: z.string().trim().max(1000).default(''),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const exceptionSchema = z.object({
  body: z.object({
    versionId: z.string().trim().min(1),
    rationale: z.string().trim().min(5).max(1000),
    scope: z.string().trim().min(2).max(200),
    expiresAt: z.string().datetime(),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const withdrawalSchema = z.object({
  body: z.object({
    versionId: z.string().trim().min(1),
    reason: z.string().trim().min(5).max(1000),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const decideWithdrawalSchema = z.object({
  body: z.object({
    decision: z.enum(['ACCEPTED', 'REJECTED']),
    decisionNote: z.string().trim().max(1000).default(''),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

function createKnowledgeRouter(auditService) {
  const router = Router();

  router.get('/resources', requireAuth, validate(listResourcesSchema), (req, res) => {
    const { query: q = '', type = '' } = req.validated.query;
    const conditions = [];
    const params = [];

    if (q) {
      params.push(`%${q}%`, `%${q}%`);
      conditions.push('(r.title LIKE ? OR r.description LIKE ?)');
    }
    if (type) {
      params.push(type);
      conditions.push('r.type = ?');
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = all(
      `SELECT r.*,
              (SELECT COUNT(*) FROM knowledge_versions v WHERE v.resource_id = r.id) AS version_count,
              (SELECT v.version_number FROM knowledge_versions v WHERE v.resource_id = r.id AND v.is_current_effective = 1 LIMIT 1) AS current_version_number,
              (SELECT v.content_hash FROM knowledge_versions v WHERE v.resource_id = r.id AND v.is_current_effective = 1 LIMIT 1) AS current_content_hash
       FROM knowledge_resources r
       ${where}
       ORDER BY r.created_at DESC`,
      params,
    );

    return res.status(200).json({ totalCount: rows.length, items: rows });
  });

  router.get('/resources/:id/versions', requireAuth, (req, res, next) => {
    const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [req.params.id]);
    if (!resource) {
      return next(ApiError.notFound('Knowledge resource not found'));
    }

    const versions = all(
      `SELECT * FROM knowledge_versions
       WHERE resource_id = ?
       ORDER BY version_number DESC`,
      [resource.id],
    ).map((v) => {
      const reviews = all(
        `SELECT kr.*, u.full_name AS reviewer_name
         FROM knowledge_reviews kr
         LEFT JOIN users u ON u.id = kr.reviewer_id
         WHERE kr.version_id = ?
         ORDER BY kr.created_at ASC`,
        [v.id],
      );
      const distinctApprovals = new Set(
        reviews
          .filter((r) => r.decision === 'APPROVE' && r.reviewed_content_hash === v.content_hash)
          .map((r) => r.reviewer_id),
      ).size;

      return {
        ...v,
        is_current_effective: Boolean(v.is_current_effective),
        approvalCount: distinctApprovals,
        requiredApprovals: 2,
        reviews,
      };
    });

    return res.status(200).json({ resource, versions });
  });

  router.post(
    '/resources',
    requireAuth,
    requirePermission('knowledge:create'),
    validate(createResourceSchema),
    async (req, res) => {
      const { title, type, projectId = null, clientId = null, variant, description, initialContent } =
        req.validated.body;

      const resourceId = crypto.randomUUID();
      let initialVersion = null;

      transaction(() => {
        run(
          `INSERT INTO knowledge_resources (id, title, type, project_id, client_id, variant, description, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [resourceId, title, type, projectId, clientId, variant, description, req.user.sub],
        );

        if (initialContent) {
          const versionId = crypto.randomUUID();
          const contentHash = hashContent(initialContent);
          run(
            `INSERT INTO knowledge_versions (id, resource_id, version_number, content, content_hash, status, author_id)
             VALUES (?, ?, 1, ?, ?, 'DRAFT', ?)`,
            [versionId, resourceId, initialContent, contentHash, req.user.sub],
          );
          initialVersion = get('SELECT * FROM knowledge_versions WHERE id = ?', [versionId]);
        }
      });

      const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [resourceId]);
      await auditService.record({
        eventType: 'KNOWLEDGE_RESOURCE_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge:${resourceId}`,
        metadata: { title, type, variant },
      });

      return res.status(201).json({ resource, initialVersion });
    },
  );

  router.post(
    '/resources/:id/versions',
    requireAuth,
    requirePermission('knowledge:create', 'knowledge:edit'),
    validate(createVersionSchema),
    async (req, res, next) => {
      const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [req.params.id]);
      if (!resource) {
        return next(ApiError.notFound('Knowledge resource not found'));
      }

      const { content, parentVersionId = null } = req.validated.body;
      if (parentVersionId) {
        const parent = get('SELECT id FROM knowledge_versions WHERE id = ?', [parentVersionId]);
        if (!parent) {
          return next(ApiError.badRequest('parentVersionId does not exist'));
        }
      }

      const maxRow = get(
        'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM knowledge_versions WHERE resource_id = ?',
        [resource.id],
      );
      const versionNumber = Number(maxRow.max_ver) + 1;
      const versionId = crypto.randomUUID();
      const contentHash = hashContent(content);

      run(
        `INSERT INTO knowledge_versions (id, resource_id, version_number, content, content_hash, parent_version_id, status, author_id)
         VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?)`,
        [versionId, resource.id, versionNumber, content, contentHash, parentVersionId, req.user.sub],
      );

      const version = get('SELECT * FROM knowledge_versions WHERE id = ?', [versionId]);
      await auditService.record({
        eventType: 'KNOWLEDGE_VERSION_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${versionId}`,
        metadata: { resourceId: resource.id, versionNumber, contentHash, parentVersionId },
      });

      return res.status(201).json({ version });
    },
  );

  router.post('/versions/:id/submit', requireAuth, async (req, res, next) => {
    const version = get('SELECT * FROM knowledge_versions WHERE id = ?', [req.params.id]);
    if (!version) {
      return next(ApiError.notFound('Knowledge version not found'));
    }
    if (version.status !== 'DRAFT' && version.status !== 'REJECTED') {
      return next(ApiError.conflict(`Cannot submit version in status ${version.status}`));
    }

    run(`UPDATE knowledge_versions SET status = 'IN_REVIEW' WHERE id = ?`, [version.id]);
    const updated = get('SELECT * FROM knowledge_versions WHERE id = ?', [version.id]);
    await auditService.record({
      eventType: 'KNOWLEDGE_VERSION_SUBMITTED',
      actorUserId: req.user.sub,
      outcome: 'SUCCESS',
      resource: `knowledge_version:${version.id}`,
      metadata: { contentHash: version.content_hash },
    });

    return res.status(200).json({ version: updated });
  });

  router.post(
    '/versions/:id/review',
    requireAuth,
    requirePermission('knowledge:review'),
    validate(reviewSchema),
    async (req, res, next) => {
      const version = get('SELECT * FROM knowledge_versions WHERE id = ?', [req.params.id]);
      if (!version) {
        return next(ApiError.notFound('Knowledge version not found'));
      }
      if (version.status !== 'IN_REVIEW') {
        return next(ApiError.conflict('Only IN_REVIEW versions can be reviewed'));
      }
      // A09: Author cannot self-approve
      if (version.author_id && version.author_id === req.user.sub) {
        return next(ApiError.forbidden('Author cannot self-review or self-approve their own version (A09)'));
      }

      const { decision, comments } = req.validated.body;
      const reviewId = crypto.randomUUID();
      run(
        `INSERT INTO knowledge_reviews (id, version_id, reviewer_id, decision, reviewed_content_hash, comments)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [reviewId, version.id, req.user.sub, decision, version.content_hash, comments],
      );

      if (decision === 'REJECT') {
        run(`UPDATE knowledge_versions SET status = 'REJECTED' WHERE id = ?`, [version.id]);
      }

      const review = get('SELECT * FROM knowledge_reviews WHERE id = ?', [reviewId]);
      await auditService.record({
        eventType: 'KNOWLEDGE_VERSION_REVIEWED',
        actorUserId: req.user.sub,
        outcome: decision === 'APPROVE' ? 'ALLOW' : 'DENY',
        resource: `knowledge_version:${version.id}`,
        metadata: { decision, contentHash: version.content_hash },
      });

      return res.status(201).json({ review });
    },
  );

  router.post(
    '/versions/:id/publish',
    requireAuth,
    requirePermission('knowledge:publish', 'knowledge:curate'),
    async (req, res, next) => {
      const version = get('SELECT * FROM knowledge_versions WHERE id = ?', [req.params.id]);
      if (!version) {
        return next(ApiError.notFound('Knowledge version not found'));
      }
      if (version.status === 'PUBLISHED') {
        return next(ApiError.conflict('Published versions are immutable (A08)'));
      }
      if (version.status !== 'IN_REVIEW') {
        return next(ApiError.conflict(`Cannot publish version in status ${version.status}`));
      }

      const reviews = all(
        `SELECT * FROM knowledge_reviews
         WHERE version_id = ? AND reviewed_content_hash = ?`,
        [version.id, version.content_hash],
      );
      const hasRejection = reviews.some((r) => r.decision === 'REJECT');
      if (hasRejection) {
        return next(ApiError.conflict('Unresolved rejection blocks publication (A09)'));
      }

      const distinctApprovers = new Set(
        reviews
          .filter((r) => r.decision === 'APPROVE' && r.reviewer_id !== version.author_id)
          .map((r) => r.reviewer_id),
      );
      if (distinctApprovers.size < 2) {
        return next(
          ApiError.conflict('Two distinct independent reviewer approvals are required before publish (A09)', {
            approvals: distinctApprovers.size,
            required: 2,
          }),
        );
      }

      const now = new Date().toISOString();
      const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [version.resource_id]);

      transaction(() => {
        // A24: Only one effective version per resource variant at a time
        run(
          `UPDATE knowledge_versions
           SET is_current_effective = 0
           WHERE resource_id IN (
             SELECT id FROM knowledge_resources WHERE id = ? AND variant = ?
           )`,
          [resource.id, resource.variant],
        );

        run(
          `UPDATE knowledge_versions
           SET status = 'PUBLISHED', is_current_effective = 1, effective_date = ?, published_at = ?
           WHERE id = ?`,
          [now, now, version.id],
        );
      });

      const published = get('SELECT * FROM knowledge_versions WHERE id = ?', [version.id]);
      await auditService.record({
        eventType: 'KNOWLEDGE_VERSION_PUBLISHED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${version.id}`,
        metadata: { contentHash: version.content_hash, effectiveDate: now, approverCount: distinctApprovers.size },
      });

      return res.status(200).json({ version: { ...published, is_current_effective: true } });
    },
  );

  router.post('/exceptions', requireAuth, validate(exceptionSchema), async (req, res, next) => {
    const { versionId, rationale, scope, expiresAt } = req.validated.body;
    const version = get('SELECT id FROM knowledge_versions WHERE id = ?', [versionId]);
    if (!version) {
      return next(ApiError.notFound('Knowledge version not found'));
    }

    const loweredScope = scope.toLowerCase();
    if (PROHIBITED_EXCEPTION_SCOPES.some((p) => loweredScope.includes(p))) {
      return next(
        ApiError.badRequest(
          'Exceptions cannot override certification, suspension, confidentiality, or client authorisation (A23)',
        ),
      );
    }

    const expiryMs = new Date(expiresAt).getTime();
    const maxExpiryMs = Date.now() + 30 * 24 * 60 * 60 * 1000;
    if (expiryMs <= Date.now() || expiryMs > maxExpiryMs) {
      return next(ApiError.badRequest('Temporary exception expiry must be in the future and <= 30 days (A23)'));
    }

    const id = crypto.randomUUID();
    run(
      `INSERT INTO knowledge_exceptions (id, version_id, authoriser_id, rationale, scope, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, versionId, req.user.sub, rationale, scope, expiresAt],
    );

    const exception = get('SELECT * FROM knowledge_exceptions WHERE id = ?', [id]);
    await auditService.record({
      eventType: 'KNOWLEDGE_EXCEPTION_CREATED',
      actorUserId: req.user.sub,
      outcome: 'SUCCESS',
      resource: `knowledge_version:${versionId}`,
      metadata: { exceptionId: id, scope, expiresAt },
    });

    return res.status(201).json({ exception });
  });

  router.post('/withdrawals', requireAuth, validate(withdrawalSchema), async (req, res, next) => {
    const { versionId, reason } = req.validated.body;
    const version = get('SELECT id FROM knowledge_versions WHERE id = ?', [versionId]);
    if (!version) {
      return next(ApiError.notFound('Knowledge version not found'));
    }

    const id = crypto.randomUUID();
    run(
      `INSERT INTO knowledge_withdrawals (id, version_id, requested_by, reason, status)
       VALUES (?, ?, ?, ?, 'PENDING')`,
      [id, versionId, req.user.sub, reason],
    );

    const withdrawal = get('SELECT * FROM knowledge_withdrawals WHERE id = ?', [id]);
    await auditService.record({
      eventType: 'KNOWLEDGE_WITHDRAWAL_REQUESTED',
      actorUserId: req.user.sub,
      outcome: 'SUCCESS',
      resource: `knowledge_version:${versionId}`,
      metadata: { withdrawalId: id, reason },
    });

    return res.status(201).json({ withdrawal });
  });

  router.post(
    '/withdrawals/:id/decide',
    requireAuth,
    requirePermission('knowledge:curate', 'knowledge:publish'),
    validate(decideWithdrawalSchema),
    async (req, res, next) => {
      const withdrawal = get('SELECT * FROM knowledge_withdrawals WHERE id = ?', [req.params.id]);
      if (!withdrawal) {
        return next(ApiError.notFound('Withdrawal request not found'));
      }
      if (withdrawal.status !== 'PENDING') {
        return next(ApiError.conflict(`Withdrawal already decided (${withdrawal.status})`));
      }

      const { decision, decisionNote } = req.validated.body;
      const now = new Date().toISOString();

      transaction(() => {
        run(
          `UPDATE knowledge_withdrawals
           SET status = ?, decided_by = ?, decision_note = ?, decided_at = ?
           WHERE id = ?`,
          [decision, req.user.sub, decisionNote, now, withdrawal.id],
        );

        if (decision === 'ACCEPTED') {
          run(
            `UPDATE knowledge_versions
             SET status = 'WITHDRAWN', is_current_effective = 0
             WHERE id = ?`,
            [withdrawal.version_id],
          );
        }
      });

      const updated = get('SELECT * FROM knowledge_withdrawals WHERE id = ?', [withdrawal.id]);
      await auditService.record({
        eventType: 'KNOWLEDGE_WITHDRAWAL_DECIDED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${withdrawal.version_id}`,
        metadata: { withdrawalId: withdrawal.id, decision },
      });

      return res.status(200).json({ withdrawal: updated });
    },
  );

  return router;
}

module.exports = { createKnowledgeRouter };
