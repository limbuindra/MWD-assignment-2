const ApiError = require('../../utils/ApiError');
const { hasAnyPermission } = require('../../config/permissions');

function getRequestContext(req) {
  return {
    ipAddress: req.ip || req.socket?.remoteAddress || null,
    userAgent: req.headers['user-agent'] || null,
  };
}

function resolveTargetUserId(actor, requestedUserId) {
  if (!requestedUserId || requestedUserId === actor.sub) {
    return actor.sub;
  }

  const canInspect = hasAnyPermission(actor.roles || [], ['identity:inspect']);
  if (!canInspect) {
    throw ApiError.forbidden('Missing identity:inspect permission to inspect another user');
  }

  return requestedUserId;
}

function createIdentityController(identityService) {
  return {
    async accessCheck(req, res) {
      const { projectId = null, clientId = null, userId } = req.validated.query;
      const subjectUserId = resolveTargetUserId(req.user, userId);

      const decision = await identityService.evaluateAccess({
        actor: req.user,
        subjectUserId,
        projectId,
        clientId,
        requestContext: getRequestContext(req),
      });

      return res.status(200).json(decision);
    },

    async listResources(req, res) {
      const { q = '', type = null } = req.validated.query;
      const result = await identityService.listIsolatedResources({
        actor: req.user,
        subjectUserId: req.user.sub,
        q,
        type,
        requestContext: getRequestContext(req),
      });

      return res.status(200).json(result);
    },

    async verifyAuthority(req, res) {
      const { userId, projectId = null, clientId = null, sources = null } = req.validated.body;
      const subjectUserId = resolveTargetUserId(req.user, userId);

      const verification = await identityService.verifyAuthorities({
        actor: req.user,
        subjectUserId,
        projectId,
        clientId,
        sources,
        requestContext: getRequestContext(req),
      });

      return res.status(200).json(verification);
    },

    async suspend(req, res) {
      const { userId, scopeType, projectId = null, clientId = null, reason, expiresAt = null } =
        req.validated.body;

      const suspension = await identityService.suspend({
        actor: req.user,
        userId,
        scopeType,
        projectId,
        clientId,
        reason,
        expiresAt,
        requestContext: getRequestContext(req),
      });

      return res.status(201).json({ suspension });
    },
  };
}

module.exports = { createIdentityController };
