const { z } = require('zod');

const listAuditLogsSchema = z.object({
  query: z.object({
    eventType: z.string().trim().min(1).max(64).optional(),
    outcome: z.enum(['ALLOW', 'DENY', 'SUCCESS', 'FAILURE']).optional(),
    actorUserId: z.string().uuid().optional(),
    subjectUserId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  body: z.any().optional(),
  params: z.any().optional(),
});

module.exports = {
  listAuditLogsSchema,
};
