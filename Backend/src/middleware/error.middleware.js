const { ZodError } = require('zod');
const ApiError = require('../utils/ApiError');
const env = require('../config/env');

function mapSqliteError(err) {
  const msg = String(err?.message || '');
  if (err?.errcode === 2067 || msg.includes('UNIQUE constraint failed')) {
    return { status: 409, message: 'A record with that value already exists' };
  }
  if (err?.errcode === 787 || msg.includes('FOREIGN KEY constraint failed')) {
    return { status: 400, message: 'Referenced record does not exist' };
  }
  if (err?.errcode === 275 || msg.includes('CHECK constraint failed')) {
    return { status: 400, message: 'Database constraint violation' };
  }
  return null;
}

function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl}`));
}

function errorHandler(err, _req, res, _next) {
  let statusCode = 500;
  let message = 'Internal server error';
  let details = null;

  const sqliteMapped = mapSqliteError(err);

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    message = 'Validation failed';
    details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
  } else if (sqliteMapped) {
    statusCode = sqliteMapped.status;
    message = sqliteMapped.message;
  } else if (err && err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token';
  } else if (err && err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired';
  }

  if (statusCode >= 500) {
    console.error(err);
  }

  const payload = { error: message };
  if (details) {
    payload.details = details;
  }
  if (env.NODE_ENV === 'development' && statusCode >= 500) {
    payload.stack = err.stack;
  }

  res.status(statusCode).json(payload);
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
