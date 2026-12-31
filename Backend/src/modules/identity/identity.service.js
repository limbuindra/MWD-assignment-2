const ApiError = require('../../utils/ApiError');
const { getPermissionsForRoles } = require('../../config/permissions');
const { SAMPLE_RESOURCES } = require('../../db/seeds/rolesAndUsers');
const { AUTHORITY_SOURCES, createDefaultAuthorityRegistry } = require('./adapters');
const defaultIdentityRepository = require('./identity.repository');

function buildResourceLabel({ projectId, clientId }) {
  const parts = [];
  if (projectId) parts.push(`project:${projectId}`);
  if (clientId) parts.push(`client:${clientId}`);
  return parts.length > 0 ? parts.join(',') : 'identity:global';
}

function createIdentityService({
  identityRepository = defaultIdentityRepository,
  authorityRegistry = createDefaultAuthorityRegistry(identityRepository),
  auditService,
  resourceCatalog = SAMPLE_RESOURCES,
}) {
  async function evaluateAccess({
    actor,
    subjectUserId,
    projectId = null,
    clientId = null,
    requestContext = {},
    recordAudit = true,
  }) {
    const targetUser = await identityRepository.findUserById(subjectUserId);
    const conditions = [];

    if (!targetUser) {
      const decision = {
        decision: 'DENY',
        allowed: false,
        canView: false,
        canReuse: false,
        subject: { id: subjectUserId, email: null, roles: [], roleNames: [], permissions: [] },
        scope: { projectId, clientId },
        blockedBySuspension: false,
        conditions: [
          { code: 'USER_EXISTS', required: true, passed: false, reason: 'User account not found' },
        ],
        failedReasons: ['User account not found'],
      };

      if (recordAudit && auditService) {
        await auditService.record({
          eventType: 'ACCESS_DECISION',
          actorUserId: actor?.sub || null,
          subjectUserId,
          outcome: 'DENY',
          resource: buildResourceLabel({ projectId, clientId }),
          ipAddress: requestContext.ipAddress,
          userAgent: requestContext.userAgent,
          metadata: { decision },
        });
      }
      return decision;
    }

    const accountActive = targetUser.accountStatus === 'ACTIVE';
    conditions.push({
      code: 'ACCOUNT_ACTIVE',
      required: true,
      passed: accountActive,
      status: targetUser.accountStatus,
      reason: accountActive
        ? 'User account is ACTIVE'
        : `User account status is ${targetUser.accountStatus}`,
    });

    // A02: Known active suspensions immediately block new activity
    const activeSuspensions = await identityRepository.findActiveSuspensions({
      userId: targetUser.id,
      projectId,
      clientId,
    });
    const userSuspensions = activeSuspensions.filter((s) => s.scopeType === 'USER');
    const projectSuspensions = projectId
      ? activeSuspensions.filter((s) => s.scopeType === 'PROJECT_ASSIGNMENT' && s.projectId === projectId)
      : [];
    const clientSuspensions = clientId
      ? activeSuspensions.filter((s) => s.scopeType === 'CLIENT_AUTHORISATION' && s.clientId === clientId)
      : [];

    conditions.push({
      code: 'NO_ACTIVE_USER_SUSPENSION',
      required: true,
      passed: userSuspensions.length === 0,
      reason:
        userSuspensions.length === 0
          ? 'No active user-level suspension'
          : `User suspended: ${userSuspensions[0].reason}`,
    });

    // A22: HR Employment Status
    const hrResult = await authorityRegistry.verify(AUTHORITY_SOURCES.HR, {
      userId: targetUser.id,
      projectId,
      clientId,
    });
    conditions.push({
      code: 'HR_EMPLOYMENT_STATUS',
      required: true,
      passed: hrResult.authorized,
      source: hrResult.source,
      status: hrResult.status,
      reason: hrResult.reason,
      metadata: hrResult.metadata,
    });

    // A22: Project Membership (when projectId supplied)
    let projectResult = null;
    if (projectId) {
      conditions.push({
        code: 'NO_ACTIVE_PROJECT_SUSPENSION',
        required: true,
        passed: projectSuspensions.length === 0,
        reason:
          projectSuspensions.length === 0
            ? `No active suspension on project ${projectId}`
            : `Project assignment suspended: ${projectSuspensions[0].reason}`,
      });

      projectResult = await authorityRegistry.verify(AUTHORITY_SOURCES.PROJECT_SYSTEM, {
        userId: targetUser.id,
        projectId,
        clientId,
      });
      conditions.push({
        code: 'PROJECT_MEMBERSHIP',
        required: true,
        passed: projectResult.authorized,
        source: projectResult.source,
        status: projectResult.status,
        reason: projectResult.reason,
        metadata: projectResult.metadata,
      });
    } else {
      conditions.push({
        code: 'PROJECT_MEMBERSHIP',
        required: false,
        passed: true,
        status: 'NOT_REQUIRED',
        reason: 'No projectId supplied',
      });
    }

    // A22: Client Authorisation List (when clientId supplied) — includes separate canView / canReuse flags
    let clientResult = null;
    if (clientId) {
      conditions.push({
        code: 'NO_ACTIVE_CLIENT_SUSPENSION',
        required: true,
        passed: clientSuspensions.length === 0,
        reason:
          clientSuspensions.length === 0
            ? `No active suspension on client ${clientId}`
            : `Client authorisation suspended: ${clientSuspensions[0].reason}`,
      });

      clientResult = await authorityRegistry.verify(AUTHORITY_SOURCES.CLIENT_AUTHORISATION_LIST, {
        userId: targetUser.id,
        projectId,
        clientId,
      });
      conditions.push({
        code: 'CLIENT_AUTHORISATION',
        required: true,
        passed: clientResult.authorized,
        source: clientResult.source,
        status: clientResult.status,
        canView: clientResult.canView,
        canReuse: clientResult.canReuse,
        reason: clientResult.reason,
        metadata: clientResult.metadata,
      });
    } else {
      conditions.push({
        code: 'CLIENT_AUTHORISATION',
        required: false,
        passed: true,
        status: 'NOT_REQUIRED',
        reason: 'No clientId supplied',
      });
    }

    const failedConditions = conditions.filter((c) => c.required && !c.passed);
    const allowed = failedConditions.length === 0;
    const blockedBySuspension = activeSuspensions.length > 0;
    const permissions = getPermissionsForRoles(targetUser.roles);

    // Separate View vs. Reuse flags on client material
    const canView = allowed && (clientResult ? clientResult.canView : true);
    const canReuse =
      allowed &&
      (clientResult ? clientResult.canReuse : permissions.includes('knowledge:reuse'));

    const decision = {
      decision: allowed ? 'ALLOW' : 'DENY',
      allowed,
      canView,
      canReuse,
      subject: {
        id: targetUser.id,
        email: targetUser.email,
        fullName: targetUser.fullName,
        roles: targetUser.roles,
        roleNames: targetUser.roleNames,
        permissions,
      },
      scope: { projectId, clientId },
      blockedBySuspension,
      conditions,
      failedReasons: failedConditions.map((c) => c.reason),
    };

    if (recordAudit && auditService) {
      await auditService.record({
        eventType: 'ACCESS_DECISION',
        actorUserId: actor?.sub || null,
        subjectUserId: targetUser.id,
        outcome: decision.decision,
        resource: buildResourceLabel({ projectId, clientId }),
        ipAddress: requestContext.ipAddress,
        userAgent: requestContext.userAgent,
        metadata: {
          scope: decision.scope,
          canView,
          canReuse,
          blockedBySuspension,
          failedReasons: decision.failedReasons,
        },
      });
    }

    return decision;
  }

  /**
   * A21 Metadata Isolation:
   * Evaluates access checks BEFORE returning titles, search suggestions,
   * specialist histories, or result counts. Unauthorized items are omitted
   * completely so counts and suggestions never leak existence.
   */
  async function listIsolatedResources({ actor, subjectUserId, q = '', type = null, requestContext = {} }) {
    const needle = (q || '').trim().toLowerCase();
    const candidates = resourceCatalog.filter((item) => {
      if (type && item.type !== type) return false;
      if (!needle) return true;
      return (
        item.title.toLowerCase().includes(needle) ||
        item.suggestion.toLowerCase().includes(needle)
      );
    });

    const authorizedItems = [];
    for (const item of candidates) {
      const check = await evaluateAccess({
        actor,
        subjectUserId,
        projectId: item.projectId,
        clientId: item.clientId,
        requestContext,
        recordAudit: false,
      });

      if (check.allowed && check.canView) {
        authorizedItems.push({
          id: item.id,
          type: item.type,
          title: item.title,
          projectId: item.projectId,
          clientId: item.clientId,
          suggestion: item.suggestion,
          specialistHistory: item.specialistHistory,
          canView: check.canView,
          canReuse: check.canReuse,
        });
      }
    }

    if (auditService) {
      await auditService.record({
        eventType: 'METADATA_ISOLATED_QUERY',
        actorUserId: actor?.sub || null,
        subjectUserId,
        outcome: 'ALLOW',
        resource: `query:${type || 'all'}`,
        ipAddress: requestContext.ipAddress,
        userAgent: requestContext.userAgent,
        metadata: { returnedCount: authorizedItems.length, query: q || null },
      });
    }

    return {
      totalCount: authorizedItems.length,
      suggestions: Array.from(new Set(authorizedItems.map((i) => i.suggestion))),
      specialistHistories: authorizedItems.map((i) => ({
        resourceId: i.id,
        history: i.specialistHistory,
      })),
      items: authorizedItems,
    };
  }

  async function verifyAuthorities({
    actor,
    subjectUserId,
    projectId = null,
    clientId = null,
    sources = null,
    requestContext = {},
  }) {
    const targetUser = await identityRepository.findUserById(subjectUserId);
    if (!targetUser) {
      throw ApiError.notFound('User not found');
    }

    const defaultSources = [AUTHORITY_SOURCES.HR];
    if (projectId) defaultSources.push(AUTHORITY_SOURCES.PROJECT_SYSTEM);
    if (clientId) defaultSources.push(AUTHORITY_SOURCES.CLIENT_AUTHORISATION_LIST);

    const requestedSources = Array.from(new Set(sources || defaultSources));
    const results = await Promise.all(
      requestedSources.map((source) =>
        authorityRegistry.verify(source, { userId: targetUser.id, projectId, clientId }),
      ),
    );
    const allAuthorized = results.every((r) => r.authorized);

    if (auditService) {
      await auditService.record({
        eventType: 'AUTHORITY_VERIFICATION',
        actorUserId: actor?.sub || null,
        subjectUserId: targetUser.id,
        outcome: allAuthorized ? 'SUCCESS' : 'DENY',
        resource: buildResourceLabel({ projectId, clientId }),
        ipAddress: requestContext.ipAddress,
        userAgent: requestContext.userAgent,
        metadata: { sources: requestedSources, allAuthorized },
      });
    }

    return { subjectId: targetUser.id, allAuthorized, results };
  }

  async function suspend({
    actor,
    userId,
    scopeType,
    projectId = null,
    clientId = null,
    reason,
    expiresAt = null,
    requestContext = {},
  }) {
    if (userId === actor.sub) {
      throw ApiError.forbidden('You cannot suspend your own account');
    }
    const targetUser = await identityRepository.findUserById(userId);
    if (!targetUser) {
      throw ApiError.notFound('Target user not found');
    }

    const suspension = await identityRepository.createSuspension({
      userId,
      scopeType,
      projectId,
      clientId,
      reason,
      createdBy: actor.sub,
      expiresAt,
    });

    if (auditService) {
      await auditService.record({
        eventType: 'SUSPENSION_CREATED',
        actorUserId: actor.sub,
        subjectUserId: userId,
        outcome: 'SUCCESS',
        resource: buildResourceLabel({ projectId, clientId }),
        ipAddress: requestContext.ipAddress,
        userAgent: requestContext.userAgent,
        metadata: { suspensionId: suspension.id, scopeType, reason, expiresAt },
      });
    }

    return suspension;
  }

  async function liftSuspension({ actor, suspensionId, reason, requestContext = {} }) {
    const existing = await identityRepository.findSuspensionById(suspensionId);
    if (!existing) throw ApiError.notFound('Suspension not found');
    if (existing.userId === actor.sub) {
      throw ApiError.forbidden('You cannot lift your own suspension');
    }
    if (existing.status !== 'ACTIVE') throw ApiError.conflict('Suspension is already lifted');

    const suspension = await identityRepository.liftSuspension(suspensionId);
    await auditService?.record({
      eventType: 'SUSPENSION_LIFTED',
      actorUserId: actor.sub,
      subjectUserId: existing.userId,
      outcome: 'SUCCESS',
      resource: buildResourceLabel(existing),
      ipAddress: requestContext.ipAddress,
      userAgent: requestContext.userAgent,
      metadata: { suspensionId, scopeType: existing.scopeType, reason },
    });
    return suspension;
  }

  // Absent when a test supplies its own repository.
  const organisations = identityRepository.organisations;

  /** Projects and clients the user may currently act on, for scope pickers. */
  async function listScopes(userId) {
    const statements = await identityRepository.listAuthorityStatements(userId);
    const projects = [];
    const clients = [];
    for (const s of statements) {
      if (s.source === AUTHORITY_SOURCES.HR) continue;
      const isProject = s.source === AUTHORITY_SOURCES.PROJECT_SYSTEM;
      const decision = await evaluateAccess({
        subjectUserId: userId,
        projectId: isProject ? s.projectId : null,
        clientId: isProject ? null : s.clientId,
        recordAudit: false,
      });
      if (!decision.canView) continue;
      if (isProject) {
        projects.push({
          id: s.projectId,
          name: organisations?.findProject(s.projectId)?.name || s.projectId,
          role: s.statementData.projectRole || null,
        });
      } else {
        clients.push({
          id: s.clientId,
          name: organisations?.findOrganisation(s.clientId)?.name || s.clientId,
          canReuse: decision.canReuse,
        });
      }
    }
    return { projects, clients, affiliation: organisations?.findAffiliation(userId) || null };
  }

  async function setAuthority({
    actor,
    userId,
    source,
    scopeId,
    status,
    canReuse,
    requestContext = {},
  }) {
    if (userId === actor.sub) {
      throw ApiError.forbidden('You cannot change your own access');
    }
    if (!(await identityRepository.findUserById(userId))) {
      throw ApiError.notFound('User not found');
    }

    const isProject = source === AUTHORITY_SOURCES.PROJECT_SYSTEM;
    if (organisations) {
      const known = isProject
        ? organisations.findProject(scopeId)
        : organisations.findOrganisation(scopeId)?.kind === 'CLIENT';
      if (!known) throw ApiError.notFound(`${isProject ? 'Project' : 'Client'} ${scopeId} not found`);
    }
    const projectId = isProject ? scopeId : null;
    const clientId = isProject ? null : scopeId;
    const statement = await identityRepository.setAuthorityStatement({
      userId,
      source,
      projectId,
      clientId,
      status,
      canReuse,
    });
    await auditService?.record({
      eventType: 'AUTHORITY_UPDATED',
      actorUserId: actor.sub,
      subjectUserId: userId,
      outcome: 'SUCCESS',
      resource: buildResourceLabel({ projectId, clientId }),
      ipAddress: requestContext.ipAddress,
      userAgent: requestContext.userAgent,
      metadata: { source, status, canReuse },
    });
    return statement;
  }

  async function setAffiliation({ actor, userId, organisationId, role, requestContext = {} }) {
    if (userId === actor.sub) {
      throw ApiError.forbidden('You cannot change your own organisation');
    }
    if (!(await identityRepository.findUserById(userId))) {
      throw ApiError.notFound('User not found');
    }
    if (!organisations.findOrganisation(organisationId)) {
      throw ApiError.notFound('Organisation not found');
    }
    const previous = organisations.findAffiliation(userId);
    const affiliation = organisations.changeAffiliation({ userId, organisationId, role });
    await auditService?.record({
      eventType: 'AFFILIATION_CHANGED',
      actorUserId: actor.sub,
      subjectUserId: userId,
      outcome: 'SUCCESS',
      resource: `organisation:${organisationId}`,
      ipAddress: requestContext.ipAddress,
      userAgent: requestContext.userAgent,
      metadata: { previousOrganisationId: previous?.organisationId || null, role },
    });
    return affiliation;
  }

  return {
    evaluateAccess,
    listIsolatedResources,
    setAffiliation,
    listOffices: () => organisations.listOffices(),
    directory: () => ({
      organisations: organisations.listOrganisations(),
      projects: organisations.listProjects(),
    }),
    verifyAuthorities,
    suspend,
    liftSuspension,
    listScopes,
    setAuthority,
    listUsers: () => identityRepository.listUsers(),
  };
}

module.exports = {
  createIdentityService,
};
