const ApiError = require('../../utils/ApiError');
const { verifyPassword } = require('../../utils/password');
const { signToken } = require('../../utils/jwt');
const defaultAuthRepository = require('./auth.repository');

function toPublicUser(user) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    accountStatus: user.accountStatus,
    roles: user.roles,
    roleNames: user.roleNames,
  };
}

function createAuthService({
  authRepository = defaultAuthRepository,
  tokenSigner = signToken,
} = {}) {
  return {
    async login({ email, password }) {
      const normalizedEmail = email.trim().toLowerCase();
      const user = await authRepository.findUserByEmailWithRoles(normalizedEmail);

      if (!user) {
        throw ApiError.unauthorized('Invalid email or password');
      }

      const passwordValid = await verifyPassword(password, user.passwordHash);
      if (!passwordValid) {
        throw ApiError.unauthorized('Invalid email or password');
      }

      if (user.accountStatus !== 'ACTIVE') {
        throw ApiError.forbidden(`Account is ${user.accountStatus}`);
      }

      const publicUser = toPublicUser(user);
      const token = tokenSigner({
        sub: publicUser.id,
        email: publicUser.email,
        roles: publicUser.roles,
      });

      return { token, user: publicUser };
    },

    async getCurrentUser(userId) {
      const user = await authRepository.findUserByIdWithRoles(userId);
      if (!user) {
        throw ApiError.notFound('User not found');
      }
      return toPublicUser(user);
    },
  };
}

module.exports = {
  createAuthService,
};
