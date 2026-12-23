const ApiError = require('../utils/ApiError');

/**
 * Validates req.body, req.query, and req.params against a Zod schema.
 * Validated values are attached to req.validated (safe with Express 5 read-only getters).
 */
function validate(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse({
      body: req.body,
      query: req.query,
      params: req.params,
    });

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      return next(ApiError.badRequest('Validation failed', details));
    }

    req.validated = result.data;
    return next();
  };
}

module.exports = validate;
