const { z } = require('zod');
const { ROLE_PERMISSION_MAP } = require('../../config/permissions');

const roleCodes = Object.keys(ROLE_PERMISSION_MAP);

const loginSchema = z.object({
  body: z.object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const signupSchema = z.object({
  body: z.object({
    fullName: z.string().trim().min(2).max(150),
    email: z.string().trim().email(),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    roleCode: z.enum(roleCodes).default('FIELD_ENGINEER'),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

module.exports = {
  loginSchema,
  signupSchema,
};
