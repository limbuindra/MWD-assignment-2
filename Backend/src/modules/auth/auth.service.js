const ApiError = require('../../utils/ApiError');
const { hashPassword, verifyPassword } = require('../../utils/password');
const { signToken } = require('../../utils/jwt');
const { SIGNUP_ROLES, getPermissionsForRoles } = require('../../config/permissions');
const defaultAuthRepository = require('./auth.repository');
const defaultIdentityRepository = require('../identity/identity.repository');

function toPublicUser(user) {
  const roles = Array.isArray(user.roles) ? user.roles : [];
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    accountStatus: user.accountStatus,
    roles,
    roleNames: Array.isArray(user.roleNames) ? user.roleNames : [],
    permissions: getPermissionsForRoles(roles),
  };
}

function createAuthService({
  authRepository = defaultAuthRepository,
  identityRepository = defaultIdentityRepository,
  auditService,
  tokenSigner = signToken,
} = {}) {
  return {
    async signup({ fullName, email, password, roleCode = 'FIELD_ENGINEER', requestContext = {} }) {
      const normalizedEmail = email.trim().toLowerCase();
      const existing = await authRepository.findUserByEmailWithRoles(normalizedEmail);
      if (existing) {
        throw ApiError.conflict('An account with this email already exists');
      }

      const passwordHash = await hashPassword(password);
      let createdUser;
      try {
        createdUser = await authRepository.createUserWithRole({
          email: normalizedEmail,
          fullName: fullName.trim(),
          passwordHash,
          roleCode,
        });
      } catch (err) {
        if (err && err.code === '23505') {
          throw ApiError.conflict('An account with this email already exists');
        }
        if (err && err.code === 'ROLE_NOT_FOUND') {
          throw ApiError.badRequest(err.message);
        }
        throw err;
      }

      const publicUser = toPublicUser(createdUser);
      const token = tokenSigner({
        sub: publicUser.id,
        email: publicUser.email,
        roles: publicUser.roles,
      });

      if (auditService) {
        await auditService.record({
          eventType: 'AUTH_SIGNUP',
          actorUserId: publicUser.id,
          subjectUserId: publicUser.id,
          outcome: 'SUCCESS',
          resource: '/api/auth/signup',
          ipAddress: requestContext.ipAddress,
          userAgent: requestContext.userAgent,
          metadata: { email: publicUser.email, roles: publicUser.roles },
        });
      }

      return { token, user: publicUser };
    },

    async login({ email, password, requestContext = {} }) {
      const normalizedEmail = email.trim().toLowerCase();
      const user = await authRepository.findUserByEmailWithRoles(normalizedEmail);

      if (!user) {
        if (auditService) {
          await auditService.record({
            eventType: 'AUTH_LOGIN_FAILED',
            actorUserId: null,
            subjectUserId: null,
            outcome: 'FAILURE',
            resource: '/api/auth/login',
            ipAddress: requestContext.ipAddress,
            userAgent: requestContext.userAgent,
            metadata: { email: normalizedEmail, reason: 'User not found' },
          });
        }
        throw ApiError.unauthorized('Invalid email or password');
      }

      const passwordValid = await verifyPassword(password, user.passwordHash);
      if (!passwordValid) {
        if (auditService) {
          await auditService.record({
            eventType: 'AUTH_LOGIN_FAILED',
            actorUserId: user.id,
            subjectUserId: user.id,
            outcome: 'FAILURE',
            resource: '/api/auth/login',
            ipAddress: requestContext.ipAddress,
            userAgent: requestContext.userAgent,
            metadata: { email: normalizedEmail, reason: 'Invalid password' },
          });
        }
        throw ApiError.unauthorized('Invalid email or password');
      }

      if (user.accountStatus !== 'ACTIVE') {
        if (auditService) {
          await auditService.record({
            eventType: 'AUTH_LOGIN_BLOCKED',
            actorUserId: user.id,
            subjectUserId: user.id,
            outcome: 'DENY',
            resource: '/api/auth/login',
            ipAddress: requestContext.ipAddress,
            userAgent: requestContext.userAgent,
            metadata: { email: normalizedEmail, accountStatus: user.accountStatus },
          });
        }
        throw ApiError.forbidden(`Account is ${user.accountStatus}`);
      }

      // A02: Known active user-level suspension blocks new activity
      if (identityRepository && typeof identityRepository.findActiveSuspensions === 'function') {
        const activeSuspensions = await identityRepository.findActiveSuspensions({
          userId: user.id,
        });
        const userSuspension = activeSuspensions.find((s) => s.scopeType === 'USER');
        if (userSuspension) {
          if (auditService) {
            await auditService.record({
              eventType: 'AUTH_LOGIN_BLOCKED',
              actorUserId: user.id,
              subjectUserId: user.id,
              outcome: 'DENY',
              resource: '/api/auth/login',
              ipAddress: requestContext.ipAddress,
              userAgent: requestContext.userAgent,
              metadata: {
                email: normalizedEmail,
                suspensionId: userSuspension.id,
                reason: userSuspension.reason,
              },
            });
          }
          throw ApiError.forbidden(`Account suspended: ${userSuspension.reason}`);
        }
      }

      const publicUser = toPublicUser(user);
      const token = tokenSigner({
        sub: publicUser.id,
        email: publicUser.email,
        roles: publicUser.roles,
      });

      if (auditService) {
        await auditService.record({
          eventType: 'AUTH_LOGIN_SUCCEEDED',
          actorUserId: publicUser.id,
          subjectUserId: publicUser.id,
          outcome: 'SUCCESS',
          resource: '/api/auth/login',
          ipAddress: requestContext.ipAddress,
          userAgent: requestContext.userAgent,
          metadata: { email: publicUser.email, roles: publicUser.roles },
        });
      }

      return { token, user: publicUser };
    },

    async getCurrentUser(userId) {
      const user = await authRepository.findUserByIdWithRoles(userId);
      if (!user) {
        throw ApiError.notFound('User not found');
      }
      return toPublicUser(user);
    },

    /** Roles offered on the sign-up form. */
    async listRoles() {
      const roles = await authRepository.listRoles();
      return roles.filter((role) => SIGNUP_ROLES.includes(role.code));
    },
  };
}

module.exports = {
  createAuthService,
};
