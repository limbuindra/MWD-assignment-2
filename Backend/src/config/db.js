const { Pool } = require('pg');
const env = require('./env');

const pool = new Pool({
  connectionString: env.DATABASE_URL,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL client error:', err);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function checkDbConnection() {
  await pool.query('SELECT 1');
}

async function closeDb() {
  await pool.end();
}

module.exports = {
  pool,
  query,
  checkDbConnection,
  closeDb,
};
