function getRequestContext(req) {
  return {
    ipAddress: req.ip || req.socket?.remoteAddress || null,
    userAgent: req.headers['user-agent'] || null,
  };
}

function createAuthController(authService) {
  return {
    async signup(req, res) {
      const { fullName, email, password, roleCode } = req.validated.body;
      const result = await authService.signup({
        fullName,
        email,
        password,
        roleCode,
        requestContext: getRequestContext(req),
      });
      return res.status(201).json(result);
    },

    async login(req, res) {
      const { email, password } = req.validated.body;
      const result = await authService.login({
        email,
        password,
        requestContext: getRequestContext(req),
      });
      return res.status(200).json(result);
    },

    async me(req, res) {
      const user = await authService.getCurrentUser(req.user.sub);
      return res.status(200).json({ user });
    },

    async roles(_req, res) {
      const roles = await authService.listRoles();
      return res.status(200).json({ roles });
    },
  };
}

module.exports = { createAuthController };
