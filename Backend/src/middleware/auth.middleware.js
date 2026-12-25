const ApiError = require('../utils/ApiError');
const { verifyToken } = require('../utils/jwt');
const { getPermissionsForRoles, hasAnyPermission } = require('../config/permissions');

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

function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required'));
    }

    const userRoles = Array.isArray(req.user.roles) ? req.user.roles : [];
    const hasRole = allowedRoles.some((role) => userRoles.includes(role));
    if (!hasRole) {
      return next(
        ApiError.forbidden('Insufficient role permissions', {
          requiredRoles: allowedRoles,
          userRoles,
        }),
      );
    }

    return next();
  };
}

function requirePermission(...requiredPermissions) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required'));
    }

    const userRoles = Array.isArray(req.user.roles) ? req.user.roles : [];
    if (!hasAnyPermission(userRoles, requiredPermissions)) {
      return next(
        ApiError.forbidden('Insufficient permissions', {
          requiredPermissions,
          userPermissions: getPermissionsForRoles(userRoles),
        }),
      );
    }

    return next();
  };
}

module.exports = {
  requireAuth,
  requireRole,
  requirePermission,
};
