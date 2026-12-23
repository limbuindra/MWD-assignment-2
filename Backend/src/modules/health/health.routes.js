const { Router } = require('express');
const { checkDbConnection } = require('../../config/db');

const router = Router();

router.get('/', async (_req, res) => {
  try {
    await checkDbConnection();
    return res.status(200).json({
      status: 'ok',
      database: 'connected',
    });
  } catch (_err) {
    return res.status(503).json({
      status: 'error',
      database: 'disconnected',
    });
  }
});

module.exports = router;
