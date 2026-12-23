const { Router } = require('express');
const healthRoutes = require('../modules/health/health.routes');

const router = Router();

router.use('/health', healthRoutes);
// Mount feature modules here as you build them:
// router.use('/auth', require('../modules/auth/auth.routes'));
// router.use('/users', require('../modules/users/users.routes'));

module.exports = router;
