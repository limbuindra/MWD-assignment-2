const { Router } = require('express');
const { checkDbConnection, formatDbError } = require('../../config.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               /db');

function createHealthRouter(checkDb = checkDbConnection) {
  const router = Router();

  router.get('/', async (_req, res) => {
    try {
      await checkDb();
      return res.status(200).json({
        status: 'ok',
        database: 'connected',
      });
    } catch (err) {
      console.error('Health check DB error:', formatDbError(err));
      return res.status(503).json({
        status: 'error',
        database: 'disconnected',
      });
    }
  });

  return router;
}

module.exports = createHealthRouter();
module.exports.createHealthRouter = createHealthRouter;
