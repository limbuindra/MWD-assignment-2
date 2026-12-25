const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const env = require('./env');

let dbInstance = null;

function getDb() {
  if (dbInstance) return dbInstance;

  if (env.SQLITE_DB_PATH !== ':memory:') {
    fs.mkdirSync(path.dirname(env.SQLITE_DB_PATH), { recursive: true });
  }

  dbInstance = new DatabaseSync(env.SQLITE_DB_PATH);
  dbInstance.exec('PRAGMA foreign_keys = ON;');
  dbInstance.exec('PRAGMA journal_mode = WAL;');
  dbInstance.exec('PRAGMA busy_timeout = 5000;');
  return dbInstance;
}

function all(sql, params = []) {
  return getDb().prepare(sql).all(...params);
}

function get(sql, params = []) {
  return getDb().prepare(sql).get(...params) || null;
}

function run(sql, params = []) {
  return getDb().prepare(sql).run(...params);
}

function exec(sql) {
  return getDb().exec(sql);
}

function transaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function formatDbError(err) {
  if (!err) return 'Unknown database error';
  return err.message || err.code || String(err);
}

function checkDbConnection() {
  get('SELECT 1 AS ok');
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

module.exports = {
  getDb,
  all,
  get,
  run,
  exec,
  transaction,
  checkDbConnection,
  closeDb,
  formatDbError,
};
