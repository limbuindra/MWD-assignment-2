const env = require('./config/env');
const { createApp } = require('./app');
const { checkDbConnection, closeDb } = require('./config/db');

async function start() {
  const app = createApp({ checkDb: checkDbConnection });

  try {
    await checkDbConnection();
    console.log('Connected to PostgreSQL');
  } catch (err) {
    console.warn('Warning: could not connect to PostgreSQL on startup:', err.message);
  }

  const server = app.listen(env.PORT, () => {
    console.log(`Server running on http://localhost:${env.PORT}`);
  });

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down gracefully...`);
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();
