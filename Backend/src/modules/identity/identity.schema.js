const { z } = require('zod');
const { AUTHORITY_SOURCES } = require('./adapters/authority.interface');

const emptyToUndefined = (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val);
const optionalScopeId = z.preprocess(emptyToUndefined, z.string().trim().min(1).max(64).optional());

const accessCheckSchema = z.object({
  query: z.object({
    projectId: optionalScopeId,
    clientId: optionalScopeId,
    userId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  }),
  body: z.any().optional(),
  params: z.any().optional(),
});

const verifyAuthoritySchema = z.object({
  body: z.object({
    userId: z.string().uuid().optional(),
    projectId: z.string().trim().min(1).max(64).optional(),
    clientId: z.string().trim().min(1).max(64).optional(),
    sources: z
      .array(
        z.enum([
          AUTHORITY_SOURCES.HR,
          AUTHORITY_SOURCES.PROJECT_SYSTEM,
          AUTHORITY_SOURCES.CLIENT_AUTHORISATION_LIST,
        ]),
      )
      .min(1)
      .optional(),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const suspendSchema = z.object({
  body: z
    .object({
      userId: z.string().uuid(),
      scopeType: z.enum(['USER', 'PROJECT_ASSIGNMENT', 'CLIENT_AUTHORISATION']),
      projectId: z.string().trim().min(1).max(64).optional(),
      clientId: z.string().trim().min(1).max(64).optional(),
      reason: z.string().trim().min(3).max(500),
      expiresAt: z.string().datetime().optional(),
    })
    .superRefine((data, ctx) => {
      if (data.scopeType === 'USER' && (data.projectId || data.clientId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['scopeType'],
          message: 'USER suspension cannot specify projectId or clientId',
        });
      }
      if (data.scopeType === 'PROJECT_ASSIGNMENT' && (!data.projectId || data.clientId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['projectId'],
          message: 'PROJECT_ASSIGNMENT suspension requires projectId and cannot specify clientId',
        });
      }
      if (data.scopeType === 'CLIENT_AUTHORISATION' && (!data.clientId || data.projectId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['clientId'],
          message: 'CLIENT_AUTHORISATION suspension requires clientId and cannot specify projectId',
        });
      }
    }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const isolatedResourcesSchema = z.object({
  query: z.object({
    q: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
    type: z.preprocess(emptyToUndefined, z.enum(['knowledge', 'inspection', 'specialist']).optional()),
  }),
  body: z.any().optional(),
  params: z.any().optional(),
});

const liftSuspensionSchema = z.object({
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({ reason: z.string().trim().min(3).max(500) }),
  query: z.any().optional(),
});

const setAuthoritySchema = z.object({
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    source: z.enum([
      AUTHORITY_SOURCES.PROJECT_SYSTEM,
      AUTHORITY_SOURCES.CLIENT_AUTHORISATION_LIST,
    ]),
    scopeId: z.string().trim().toUpperCase().min(1).max(64),
    status: z.enum(['ACTIVE', 'REVOKED']),
    canReuse: z.boolean().default(false),
  }),
  query: z.any().optional(),
});

const setAffiliationSchema = z.object({
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    organisationId: z.string().trim().min(1).max(64),
    role: z.string().trim().min(2).max(100),
  }),
  query: z.any().optional(),
});

module.exports = {
  setAffiliationSchema,
  accessCheckSchema,
  verifyAuthoritySchema,
  suspendSchema,
  isolatedResourcesSchema,
  liftSuspensionSchema,
  setAuthoritySchema,
};
