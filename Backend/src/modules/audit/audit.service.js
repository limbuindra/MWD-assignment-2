const defaultAuditRepository = require('./audit.repository');

function createAuditService(repository = defaultAuditRepository) {
  return {
    async record(entry) {
      try {
        return await repository.createAuditLog({
          eventType: entry.eventType,
          actorUserId: entry.actorUserId || null,
          subjectUserId: entry.subjectUserId || null,
          outcome: entry.outcome,
          resource: entry.resource || null,
          ipAddress: entry.ipAddress || null,
          userAgent: entry.userAgent || null,
          metadata: entry.metadata || {},
        });
      } catch (err) {
        console.error('Audit log write failed:', err.message);
        return null;
      }
    },

    async getLogs(filters) {
      return repository.listAuditLogs(filters);
    },
  };
}

module.exports = {
  createAuditService,
};
