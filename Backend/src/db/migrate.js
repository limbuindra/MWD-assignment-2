const fs = require('node:fs');
const path = require('node:path');
const { exec, get, run, transaction, closeDb } = require('../config/db');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function runMigrations() {
  exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const filename of files) {
    const existing = get(
      'SELECT filename FROM schema_migrations WHERE filename = ?',
      [filename],
    );
    if (existing) {
      console.log(`Skipping already applied migration: ${filename}`);
      continue;
    }

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
    transaction(() => {
      exec(sql);
      run('INSERT INTO schema_migrations (filename) VALUES (?)', [filename]);
    });
    console.log(`Applied migration: ${filename}`);
  }
}

if (require.main === module) {
  try {
    runMigrations();
  } catch (err) {
    console.error('Migration failed:', err);
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}

module.exports = { runMigrations };
