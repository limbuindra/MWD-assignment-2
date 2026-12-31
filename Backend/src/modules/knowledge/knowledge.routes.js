const crypto = require('node:crypto');
const { Router } = require('express');
const { z } = require('zod');
const { all, get, run, transaction } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');
const { hasAnyPermission } = require('../../config/permissions');
const model = require('./knowledge.model');

function hashContent(content) {
  return crypto.createHash('sha256').update(String(content), 'utf8').digest('hex');
}

const PROHIBITED_EXCEPTION_SCOPES = ['certification', 'suspension', 'confidentiality', 'client_auth'];

const RESOURCE_NOT_FOUND = 'Knowledge resource not found';
const VERSION_NOT_FOUND = 'Knowledge version not found';
const CONTRIBUTION_NOT_FOUND = 'Contribution not found';

/** Restrictions belong to the owner; stewards may record them on an owner's behalf. */
function canRestrict(user, affiliation, ownerOrganisationId) {
  if (hasAnyPermission(user.roles || [], ['knowledge:curate'])) return true;
  return (
    affiliation?.organisationId === ownerOrganisationId &&
    hasAnyPermission(user.roles || [], ['knowledge:withdraw', 'client:authorise'])
  );
}

function requireContribution(versionId, authorId) {
  if (!model.insertAuthorContribution(versionId, authorId)) {
    throw ApiError.conflict(
      'Your organisation is not recorded yet. Ask a security administrator to add it',
    );
  }
}

/** Unpublished work is only shown to people who write, review or publish it. */
function canSeeUnpublished(user) {
  return hasAnyPermission(user.roles || [], [
    'knowledge:create',
    'knowledge:edit',
    'knowledge:review',
    'knowledge:publish',
  ]);
}

function findVersion(id) {
  return get(
    `SELECT v.*, r.project_id, r.client_id, r.title AS resource_title
     FROM knowledge_versions v
     JOIN knowledge_resources r ON r.id = v.resource_id
     WHERE v.id = ?`,
    [id],
  );
}

const listResourcesSchema = z.object({
  query: z.object({
    query: z.string().trim().optional(),
    type: z.string().trim().optional(),
  }),
  body: z.any().optional(),
  params: z.any().optional(),
});

const DERIVATION_TYPES = ['TRANSLATION', 'ADAPTATION', 'INCORPORATION'];
const contextValue = z.string().trim().max(100).default('');
const variantFields = {
  region: contextValue,
  equipmentConfiguration: contextValue,
  installation: contextValue,
};

const createResourceSchema = z.object({
  body: z.object({
    title: z.string().trim().min(2).max(200),
    type: z.string().trim().min(2).max(64).default('guidance'),
    projectId: z.string().trim().max(64).optional(),
    clientId: z.string().trim().max(64).optional(),
    variant: z.object({ name: z.string().trim().min(1).max(64), ...variantFields }).optional(),
    description: z.string().trim().max(1000).default(''),
    initialContent: z.string().min(1).optional(),
    // Set together with initialContent when the resource is adapted from another one.
    parentVersionId: z.string().trim().optional(),
    derivationType: z.enum(DERIVATION_TYPES).default('ADAPTATION'),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const createVersionSchema = z.object({
  body: z.object({
    content: z.string().min(1),
    parentVersionId: z.string().trim().optional(),
    variantId: z.string().trim().optional(),
    derivationType: z.enum(DERIVATION_TYPES).default('ADAPTATION'),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const createVariantSchema = z.object({
  body: z.object({ name: z.string().trim().min(1).max(64), ...variantFields }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const contributionSchema = z.object({
  body: z.object({
    sectionRef: z.string().trim().min(1).max(120),
    ownerOrganisationId: z.string().trim().min(1).max(64),
    contributorEmail: z.string().trim().email().optional(),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const restrictionSchema = z.object({
  body: z.object({
    kind: z.enum(['NO_INCORPORATION', 'VIEW_ONLY']),
    validUntil: z.string().datetime().optional(),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const reviewSchema = z.object({
  body: z.object({
    decision: z.enum(['APPROVE', 'REJECT']),
    comments: z.string().trim().max(1000).default(''),
    contentHash: z.string().trim().optional(),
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

function createKnowledgeRouter(auditService, guard) {
  const router = Router();

  /** Checks that a version may be the source of a draft in `target`, a resource-like scope. */
  async function assertUsableSource(req, source, target, derived) {
    const access = await guard.assertVisible(req, source, 'Source version not found');
    if (source.resource_id !== target.id) {
      if (source.status !== 'PUBLISHED') {
        throw ApiError.conflict('Only published versions can be adapted');
      }
      // Adapting another resource is reuse, which clients grant separately from viewing (A22).
      if (!access.canReuse) {
        throw ApiError.forbidden('You can view this source but are not authorised to reuse it (A22)');
      }
    }
    if (!derived) return;
    const contributions = model.listContributions(source.id);
    const viewOnly = contributions.find((c) => c.restrictions.some((r) => r.kind === 'VIEW_ONLY'));
    const blocked = viewOnly || model.findForbiddenIncorporation(contributions, target);
    if (blocked) {
      throw ApiError.conflict(
        `"${blocked.sectionRef}" is marked ${viewOnly ? 'view only' : 'no incorporation'} by its owner and cannot be used here (BR08)`,
      );
    }
  }

  router.get('/resources', requireAuth, validate(listResourcesSchema), async (req, res) => {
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
              (SELECT COUNT(*) FROM knowledge_versions v WHERE v.resource_id = r.id AND v.status IN ('PUBLISHED', 'WITHDRAWN')) AS released_count,
              (SELECT COUNT(*) FROM knowledge_versions v WHERE v.resource_id = r.id AND v.status = 'IN_REVIEW') AS in_review_count,
              (SELECT COUNT(*) FROM knowledge_versions v WHERE v.resource_id = r.id AND v.status = 'DRAFT') AS draft_count,
              (SELECT COUNT(*) FROM knowledge_withdrawals w JOIN knowledge_versions v ON v.id = w.version_id
                 WHERE v.resource_id = r.id AND w.status = 'PENDING') AS pending_withdrawal_count,
              (SELECT MAX(v.published_at) FROM knowledge_versions v WHERE v.resource_id = r.id AND v.is_current_effective = 1) AS current_published_at
       FROM knowledge_resources r
       ${where}
       ORDER BY r.created_at DESC`,
      params,
    );

    const seeAll = canSeeUnpublished(req.user);
    const items = (await guard.filterVisible(req, rows))
      .filter((r) => seeAll || r.released_count > 0)
      .map((r) =>
        seeAll ? r : { ...r, version_count: r.released_count, in_review_count: 0, draft_count: 0 },
      )
      .map((r) => {
        const variants = model.listVariants(r.id);
        return { ...r, variants: seeAll ? variants : variants.filter((v) => v.effectiveVersionId) };
      });

    return res.status(200).json({ totalCount: items.length, items });
  });

  router.get('/resources/:id/versions', requireAuth, async (req, res) => {
    const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [req.params.id]);
    const access = await guard.assertVisible(req, resource, RESOURCE_NOT_FOUND);
    const seeAll = canSeeUnpublished(req.user);

    const versions = all(
      `SELECT v.*, u.full_name AS author_name
       FROM knowledge_versions v
       LEFT JOIN users u ON u.id = v.author_id
       WHERE v.resource_id = ?
       ORDER BY v.version_number DESC`,
      [resource.id],
    ).filter((v) => seeAll || ['PUBLISHED', 'WITHDRAWN'].includes(v.status));

    // The source of an adaptation may sit in a scope this reader cannot see (A21).
    for (const v of versions) {
      v.derivedFrom = await guard.filterVisible(req, model.listSources(v.id));
      if (!v.derivedFrom.some((s) => s.versionId === v.parent_version_id)) v.parent_version_id = null;
    }
    const ownAffiliation = model.findAffiliation(req.user.sub);

    const detailed = versions.map((v) => {
      const reviews = all(
        `SELECT kr.*, u.full_name AS reviewer_name
         FROM knowledge_reviews kr
         LEFT JOIN users u ON u.id = kr.reviewer_id
         WHERE kr.version_id = ?
         ORDER BY kr.created_at ASC`,
        [v.id],
      );
      const contributorIds = model.listContributorIds(v);
      const distinctApprovals = new Set(
        reviews
          .filter(
            (r) =>
              r.decision === 'APPROVE' &&
              r.reviewed_content_hash === v.content_hash &&
              !contributorIds.has(r.reviewer_id),
          )
          .map((r) => r.reviewer_id),
      ).size;

      return {
        ...v,
        is_current_effective: Boolean(v.is_current_effective),
        approvalCount: distinctApprovals,
        requiredApprovals: 2,
        isContributor: contributorIds.has(req.user.sub),
        contributions: model.listContributions(v.id).map((c) => {
          const hidden = c.ownerKind === 'CLIENT' && c.ownerOrganisationId !== resource.client_id;
          return {
            ...c,
            ownerOrganisationId: hidden ? null : c.ownerOrganisationId,
            ownerName: hidden ? 'Restricted organisation' : c.ownerName,
            canRestrict: canRestrict(req.user, ownAffiliation, c.ownerOrganisationId),
          };
        }),
        ownsContribution: Boolean(
          model
            .listContributions(v.id)
            .some((c) => c.ownerOrganisationId === ownAffiliation?.organisationId),
        ),
        reviews: seeAll ? reviews : [],
        withdrawals: all(
          `SELECT w.*, u.full_name AS requested_by_name
           FROM knowledge_withdrawals w
           LEFT JOIN users u ON u.id = w.requested_by
           WHERE w.version_id = ?
           ORDER BY w.created_at DESC`,
          [v.id],
        ),
        exceptions: all(
          `SELECT e.*, u.full_name AS authoriser_name
           FROM knowledge_exceptions e
           LEFT JOIN users u ON u.id = e.authoriser_id
           WHERE e.version_id = ?
           ORDER BY e.expires_at DESC`,
          [v.id],
        ),
      };
    });

    return res.status(200).json({
      resource,
      variants: seeAll
        ? model.listVariants(resource.id)
        : model.listVariants(resource.id).filter((kv) => versions.some((v) => v.variant_id === kv.id)),
      possibleOwners: seeAll ? model.listPossibleOwners(resource) : [],
      access: { canView: access.canView, canReuse: access.canReuse },
      versions: detailed,
    });
  });

  router.post(
    '/resources',
    requireAuth,
    requirePermission('knowledge:create'),
    validate(createResourceSchema),
    async (req, res) => {
      const { title, type, projectId = null, clientId = null, description, initialContent } =
        req.validated.body;
      const variant = req.validated.body.variant || {
        name: 'General',
        region: '',
        equipmentConfiguration: '',
        installation: '',
      };

      const { parentVersionId = null, derivationType } = req.validated.body;
      const resourceId = crypto.randomUUID();
      const scope = { id: resourceId, project_id: projectId, client_id: clientId };
      await guard.assertScope(req, scope);
      if (parentVersionId) {
        await assertUsableSource(req, findVersion(parentVersionId), scope, true);
        if (!initialContent) throw ApiError.badRequest('An adaptation needs content');
      }

      let initialVersion = null;

      transaction(() => {
        run(
          `INSERT INTO knowledge_resources (id, title, type, project_id, client_id, description, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [resourceId, title, type, projectId, clientId, description, req.user.sub],
        );
        const variantId = model.insertVariant(resourceId, variant);

        if (initialContent) {
          const versionId = crypto.randomUUID();
          const contentHash = hashContent(initialContent);
          run(
            `INSERT INTO knowledge_versions (id, resource_id, variant_id, version_number, content, content_hash, parent_version_id, status, author_id)
             VALUES (?, ?, ?, 1, ?, ?, ?, 'DRAFT', ?)`,
            [versionId, resourceId, variantId, initialContent, contentHash, parentVersionId, req.user.sub],
          );
          if (parentVersionId) {
            model.insertDerivation(parentVersionId, versionId, derivationType);
            model.carryContributions(parentVersionId, versionId);
          }
          requireContribution(versionId, req.user.sub);
          initialVersion = get('SELECT * FROM knowledge_versions WHERE id = ?', [versionId]);
        }
      });

      const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [resourceId]);
      await auditService.record({
        eventType: 'KNOWLEDGE_RESOURCE_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge:${resourceId}`,
        metadata: { title, type, variant: variant.name },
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
      await guard.assertVisible(req, resource, RESOURCE_NOT_FOUND);

      const { content, parentVersionId = null, derivationType } = req.validated.body;
      const parent = parentVersionId ? findVersion(parentVersionId) : null;
      const variants = model.listVariants(resource.id);
      const variantId =
        req.validated.body.variantId ||
        (parent?.resource_id === resource.id ? parent.variant_id : null) ||
        (variants.length === 1 ? variants[0].id : null);
      if (!variants.some((v) => v.id === variantId)) {
        return next(ApiError.badRequest('Choose which variant this version is for'));
      }
      // A version of another variant or resource is derived; one of the same variant is a revision.
      const derived = Boolean(parentVersionId) && parent?.variant_id !== variantId;

      if (parentVersionId) await assertUsableSource(req, parent, resource, derived);

      const maxRow = get(
        'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM knowledge_versions WHERE resource_id = ?',
        [resource.id],
      );
      const versionNumber = Number(maxRow.max_ver) + 1;
      const versionId = crypto.randomUUID();
      const contentHash = hashContent(content);

      const startsFrom =
        parentVersionId ||
        get(
          `SELECT id FROM knowledge_versions WHERE variant_id = ? AND status <> 'REJECTED'
           ORDER BY version_number DESC LIMIT 1`,
          [variantId],
        )?.id;

      transaction(() => {
        run(
          `INSERT INTO knowledge_versions (id, resource_id, variant_id, version_number, content, content_hash, parent_version_id, status, author_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)`,
          [versionId, resource.id, variantId, versionNumber, content, contentHash, parentVersionId, req.user.sub],
        );
        if (derived) model.insertDerivation(parentVersionId, versionId, derivationType);
        if (startsFrom) model.carryContributions(startsFrom, versionId);
        requireContribution(versionId, req.user.sub);
      });

      const version = get('SELECT * FROM knowledge_versions WHERE id = ?', [versionId]);
      await auditService.record({
        eventType: 'KNOWLEDGE_VERSION_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${versionId}`,
        metadata: {
          resourceId: resource.id,
          variantId,
          versionNumber,
          contentHash,
          parentVersionId,
          derivationType: derived ? derivationType : null,
        },
      });

      return res.status(201).json({ version });
    },
  );

  router.post(
    '/resources/:id/variants',
    requireAuth,
    requirePermission('knowledge:edit', 'knowledge:curate'),
    validate(createVariantSchema),
    async (req, res, next) => {
      const resource = get('SELECT * FROM knowledge_resources WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, resource, RESOURCE_NOT_FOUND);
      const clash = model.findVariantClash(resource.id, req.validated.body);
      if (clash) {
        return next(
          ApiError.conflict(`"${clash.name}" already uses that name or covers the same conditions (BR06)`),
        );
      }
      const id = model.insertVariant(resource.id, req.validated.body);
      await auditService.record({
        eventType: 'KNOWLEDGE_VARIANT_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge:${resource.id}`,
        metadata: { variantId: id, ...req.validated.body },
      });
      return res.status(201).json({ variant: model.findVariant(id) });
    },
  );

  router.post(
    '/versions/:id/contributions',
    requireAuth,
    requirePermission('knowledge:create', 'knowledge:edit'),
    validate(contributionSchema),
    async (req, res, next) => {
      const version = findVersion(req.params.id);
      await guard.assertVisible(req, version, VERSION_NOT_FOUND);
      if (version.author_id !== req.user.sub && !hasAnyPermission(req.user.roles, ['knowledge:curate'])) {
        return next(ApiError.forbidden('Only the author or a Knowledge Steward can record contributions'));
      }
      if (version.status !== 'DRAFT') {
        return next(ApiError.conflict('Contributions are fixed once a version is submitted (BR01)'));
      }
      const { sectionRef, ownerOrganisationId, contributorEmail } = req.validated.body;
      if (!model.listPossibleOwners(version).some((o) => o.id === ownerOrganisationId)) {
        return next(ApiError.badRequest('That organisation cannot own a section of this resource'));
      }
      let contributorId = req.user.sub;
      if (contributorEmail) {
        contributorId = get('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [contributorEmail])?.id;
        if (!contributorId) return next(ApiError.badRequest('No one is registered with that email'));
      }
      const id = model.insertContribution({
        versionId: version.id,
        sectionRef,
        contributorId,
        ownerOrganisationId,
      });
      await auditService.record({
        eventType: 'KNOWLEDGE_CONTRIBUTION_RECORDED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${version.id}`,
        metadata: { contributionId: id, sectionRef, ownerOrganisationId, contributorId },
      });
      return res.status(201).json({ id });
    },
  );

  // Removing a contribution also removes its owner's rights, so only a steward may do it.
  router.delete(
    '/contributions/:id',
    requireAuth,
    requirePermission('knowledge:curate'),
    async (req, res, next) => {
      const contribution = model.findContribution(req.params.id);
      const version = contribution && findVersion(contribution.version_id);
      await guard.assertVisible(req, version, CONTRIBUTION_NOT_FOUND);
      if (version.status !== 'DRAFT') {
        return next(ApiError.conflict('Contributions are fixed once a version is submitted (BR01)'));
      }
      const byAuthor = model
        .listContributions(version.id)
        .filter((c) => c.contributorId === version.author_id);
      if (byAuthor.length === 1 && byAuthor[0].id === contribution.id) {
        return next(ApiError.conflict("The author's only contribution cannot be removed"));
      }
      run('DELETE FROM resource_contributions WHERE id = ?', [contribution.id]);
      await auditService.record({
        eventType: 'KNOWLEDGE_CONTRIBUTION_REMOVED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${version.id}`,
        metadata: {
          sectionRef: contribution.section_ref,
          ownerOrganisationId: contribution.owner_organisation_id,
        },
      });
      return res.status(200).json({ removed: true });
    },
  );

  router.post(
    '/contributions/:id/restrictions',
    requireAuth,
    validate(restrictionSchema),
    async (req, res, next) => {
      const contribution = model.findContribution(req.params.id);
      const version = contribution && findVersion(contribution.version_id);
      await guard.assertVisible(req, version, CONTRIBUTION_NOT_FOUND);
      const affiliation = model.findAffiliation(req.user.sub);
      if (!canRestrict(req.user, affiliation, contribution.owner_organisation_id)) {
        return next(ApiError.forbidden('Only the owning organisation or a Knowledge Steward can do this'));
      }
      const { kind, validUntil = null } = req.validated.body;
      if (validUntil && new Date(validUntil).getTime() <= Date.now()) {
        return next(ApiError.badRequest('The end date must be in the future'));
      }
      model.insertRestriction({
        contributionId: contribution.id,
        kind,
        setBy: req.user.sub,
        validUntil,
      });
      await auditService.record({
        eventType: 'KNOWLEDGE_RESTRICTION_SET',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${version.id}`,
        metadata: { contributionId: contribution.id, kind, validUntil },
      });
      return res.status(201).json({ kind, validUntil });
    },
  );

  router.post(
    '/versions/:id/submit',
    requireAuth,
    requirePermission('knowledge:create', 'knowledge:edit'),
    async (req, res, next) => {
      const version = findVersion(req.params.id);
      await guard.assertVisible(req, version, VERSION_NOT_FOUND);
      if (
        version.author_id !== req.user.sub &&
        !hasAnyPermission(req.user.roles, ['knowledge:curate'])
      ) {
        return next(ApiError.forbidden('Only the author or a Knowledge Steward can submit this draft'));
      }
      if (version.status === 'REJECTED') {
        return next(
          ApiError.conflict('This version was rejected. Create a new version that addresses the review'),
        );
      }
      if (version.status !== 'DRAFT') {
        return next(ApiError.conflict(`Cannot submit version in status ${version.status}`));
      }

      const forbidden = model.findForbiddenIncorporation(model.listContributions(version.id), version);
      if (forbidden) {
        return next(
          ApiError.conflict(
            `"${forbidden.sectionRef}" is marked no incorporation by its owner. Remove it before submitting (BR08)`,
          ),
        );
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
    },
  );

  router.post(
    '/versions/:id/review',
    requireAuth,
    requirePermission('knowledge:review'),
    validate(reviewSchema),
    async (req, res, next) => {
      const version = findVersion(req.params.id);
      await guard.assertVisible(req, version, VERSION_NOT_FOUND);
      if (version.status !== 'IN_REVIEW') {
        return next(ApiError.conflict('Only IN_REVIEW versions can be reviewed'));
      }
      // A09 / BR05: nobody approves work they wrote or contributed to
      if (version.author_id === req.user.sub || model.isContributor(version.id, req.user.sub)) {
        await auditService.record({
          eventType: 'KNOWLEDGE_REVIEW_REFUSED',
          actorUserId: req.user.sub,
          outcome: 'DENY',
          resource: `knowledge_version:${version.id}`,
          metadata: { reason: 'Reviewer is the author or a contributor' },
        });
        return next(ApiError.forbidden('You wrote or contributed to this version, so someone else must review it (A09)'));
      }

      const { decision, comments, contentHash } = req.validated.body;
      if (contentHash && contentHash !== version.content_hash) {
        return next(ApiError.conflict('Stale review: the content changed since you opened it'));
      }
      if (decision === 'REJECT' && comments.length < 5) {
        return next(ApiError.badRequest('Explain what must change before rejecting a version'));
      }
      const alreadyReviewed = get(
        `SELECT id FROM knowledge_reviews
         WHERE version_id = ? AND reviewer_id = ? AND reviewed_content_hash = ?`,
        [version.id, req.user.sub, version.content_hash],
      );
      if (alreadyReviewed) {
        return next(ApiError.conflict('You have already reviewed this content'));
      }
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
      const version = findVersion(req.params.id);
      await guard.assertVisible(req, version, VERSION_NOT_FOUND);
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

      const contributorIds = model.listContributorIds(version);
      const distinctApprovers = new Set(
        reviews
          .filter((r) => r.decision === 'APPROVE' && !contributorIds.has(r.reviewer_id))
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

      transaction(() => {
        // A24: Only one effective version per variant at a time
        run(
          `UPDATE knowledge_versions
           SET is_current_effective = 0
           WHERE variant_id = ?`,
          [version.variant_id],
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

  router.post(
    '/exceptions',
    requireAuth,
    requirePermission('project:manage', 'knowledge:curate'),
    validate(exceptionSchema),
    async (req, res, next) => {
      const { versionId, rationale, scope, expiresAt } = req.validated.body;
      const version = findVersion(versionId);
      await guard.assertVisible(req, version, VERSION_NOT_FOUND);
      if (version.status !== 'PUBLISHED') {
        return next(ApiError.conflict('Exceptions apply to published versions only'));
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
    },
  );

  router.post(
    '/withdrawals',
    requireAuth,
    requirePermission('knowledge:withdraw'),
    validate(withdrawalSchema),
    async (req, res, next) => {
      const { versionId, reason } = req.validated.body;
      const version = findVersion(versionId);
      await guard.assertVisible(req, version, VERSION_NOT_FOUND);
      if (version.status !== 'PUBLISHED') {
        return next(ApiError.conflict('Only published versions can be withdrawn'));
      }
      if (
        get(`SELECT id FROM knowledge_withdrawals WHERE version_id = ? AND status = 'PENDING'`, [
          versionId,
        ])
      ) {
        return next(ApiError.conflict('A withdrawal request is already pending for this version'));
      }
      // UC05: organisations withdraw their own contributions, not other people's
      const organisationId = model.findAffiliation(req.user.sub)?.organisationId;
      const owned = model
        .listContributions(versionId)
        .filter((c) => c.ownerOrganisationId === organisationId);
      if (!owned.length) {
        return next(
          ApiError.forbidden('Your organisation does not own any part of this version (UC05)'),
        );
      }

      const id = crypto.randomUUID();
      transaction(() => {
        run(
          `INSERT INTO knowledge_withdrawals (id, version_id, requested_by, reason, status)
           VALUES (?, ?, ?, ?, 'PENDING')`,
          [id, versionId, req.user.sub, reason],
        );
        for (const c of owned) {
          run('INSERT INTO withdrawal_contributions (withdrawal_id, contribution_id) VALUES (?, ?)', [
            id,
            c.id,
          ]);
        }
      });

      const withdrawal = get('SELECT * FROM knowledge_withdrawals WHERE id = ?', [id]);
      await auditService.record({
        eventType: 'KNOWLEDGE_WITHDRAWAL_REQUESTED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `knowledge_version:${versionId}`,
        metadata: { withdrawalId: id, reason, sections: owned.map((c) => c.sectionRef) },
      });

      return res.status(201).json({ withdrawal });
    },
  );

  router.post(
    '/withdrawals/:id/decide',
    requireAuth,
    requirePermission('knowledge:curate', 'knowledge:publish'),
    validate(decideWithdrawalSchema),
    async (req, res, next) => {
      const withdrawal = get('SELECT * FROM knowledge_withdrawals WHERE id = ?', [req.params.id]);
      await guard.assertVisible(
        req,
        withdrawal && findVersion(withdrawal.version_id),
        'Withdrawal request not found',
      );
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
