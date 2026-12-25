const path = require('node:path');
const dotenv = require('dotenv');
const { z } = require('zod');

dotenv.config();

const defaultDbPath = path.resolve(__dirname, '../../data/asterion.sqlite');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5001),
  SQLITE_DB_PATH: z.string().trim().min(1).default(defaultDbPath),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('1d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  console.error(`Invalid environment configuration:\n${details}`);
  process.exit(1);
}

const resolvedDbPath =
  parsed.data.SQLITE_DB_PATH === ':memory:'
    ? ':memory:'
    : path.resolve(path.resolve(__dirname, '../..'), parsed.data.SQLITE_DB_PATH);

module.exports = {
  ...parsed.data,
  SQLITE_DB_PATH: resolvedDbPath,
};
