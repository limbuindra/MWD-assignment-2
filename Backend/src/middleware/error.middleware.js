const { ZodError } = require('zod');
const ApiError = require('../utils/ApiError');
const env = require('../config/env');

const PG_ERROR_MAP = {
  '23505': { status: 409, message: 'A record with that value already exists' },
  '23503': { status: 400, message: 'Referenced record does not exist' },
  '22P02': { status: 400, message: 'Invalid input syntax' },
};

function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl}`));
}

function errorHandler(err, _req, res, _next) {
  let statusCode = 500;
  let message = 'Internal server error';
  let details = null;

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
  } else if (err && err.code && PG_ERROR_MAP[err.code]) {
    statusCode = PG_ERROR_MAP[err.code].status;
    message = PG_ERROR_MAP[err.code].message;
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
