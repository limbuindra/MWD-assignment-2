const http = require('node:http');
const env = require('./config/env');
const { createApp } = require('./app');
const { checkDbConnection, closeDb, formatDbError } = require('./config/db');

async function start() {
  const app = createApp({ checkDb: checkDbConnection });

  try {
    checkDbConnection();
    console.log(`Connected to SQLite database: ${env.SQLITE_DB_PATH}`);
  } catch (err) {
    console.warn('Warning: could not connect to SQLite on startup:', formatDbError(err));
  }

  const server = http.createServer(app);

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Port ${env.PORT} is already in use. Stop the existing process (lsof -ti:${env.PORT} | xargs kill -9) or change PORT in Backend/.env.`,
      );
    } else {
      console.error('Server failed to start:', err.message || err.code || err);
    }
    process.exit(1);
  });

  server.listen(env.PORT, () => {
    console.log(`Server running on http://localhost:${env.PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down gracefully...`);
    server.close(async () => {
      await closeDb().catch(() => {});
      if (signal === 'SIGUSR2') {
        process.kill(process.pid, 'SIGUSR2');
      } else {
        process.exit(0);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGUSR2', () => shutdown('SIGUSR2'));
}

start();
