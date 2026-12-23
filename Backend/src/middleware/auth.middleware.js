const ApiError = require('../utils/ApiError');
const { verifyToken } = require('../utils/jwt');

function requireAuth(req, _res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(ApiError.unauthorized('Missing or invalid authorization header'));
  }

  const token = header.slice(7).trim();
  if (!token) {
    return next(ApiError.unauthorized('Missing authentication token'));
  }

  try {
    req.user = verifyToken(token);
    return next();
  } catch (_err) {
    return next(ApiError.unauthorized('Invalid or expired token'));
  }
}

module.exports = {
  requireAuth,
};
