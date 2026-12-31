const ApiError = require('../../utils/ApiError');

/**
 * Applies the Access Decision Engine to stored records (A21, UC17).
 * Records carry snake_case `project_id` / `client_id` scope columns.
 */
function createAccessGuard(identityService) {
  function evaluate(req, scope = {}, recordAudit = false) {
    return identityService.evaluateAccess({
      actor: req.user,
      subjectUserId: req.user.sub,
      projectId: scope.project_id || null,
      clientId: scope.client_id || null,
      requestContext: {
        ipAddress: req.ip || null,
        userAgent: req.headers['user-agent'] || null,
      },
      recordAudit,
    });
  }

  return {
    evaluate,

    /** For actions on a scope the caller named: explains why access was refused. */
    async assertScope(req, scope = {}) {
      const decision = await evaluate(req, scope);
      if (!decision.allowed || !decision.canView) {
        await evaluate(req, scope, true);
        throw ApiError.forbidden(
          decision.failedReasons[0] || 'You do not have access to this project or client',
          { failedReasons: decision.failedReasons },
        );
      }
      return decision;
    },

    /** For existing records: answers 404 so the record's existence is not disclosed. */
    async assertVisible(req, record, notFoundMessage) {
      if (!record) throw ApiError.notFound(notFoundMessage);
      const decision = await evaluate(req, record);
      if (!decision.allowed || !decision.canView) {
        await evaluate(req, record, true);
        throw ApiError.notFound(notFoundMessage);
      }
      return decision;
    },

    /** Drops records outside the caller's scope before anything is counted. */
    async filterVisible(req, records) {
      const cache = new Map();
      const visible = [];
      for (const record of records) {
        const key = `${record.project_id || ''}|${record.client_id || ''}`;
        if (!cache.has(key)) {
          const decision = await evaluate(req, record);
          cache.set(key, decision.allowed && decision.canView);
        }
        if (cache.get(key)) visible.push(record);
      }
      return visible;
    },
  };
}

module.exports = { createAccessGuard };
