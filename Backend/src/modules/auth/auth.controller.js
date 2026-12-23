function createAuthController(authService) {
  return {
    async login(req, res) {
      const { email, password } = req.validated.body;
      const result = await authService.login({ email, password });
      return res.status(200).json(result);
    },

    async me(req, res) {
      const user = await authService.getCurrentUser(req.user.sub);
      return res.status(200).json({ user });
    },
  };
}

module.exports = { createAuthController };
