const crypto = require('node:crypto');
const { get, all, run } = require('../../config/db');

function parseJson(value, fallback = {}) {
  if (!value) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (_err) {
    return fallback;
  }
}

function mapStatementRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    source: row.source,
    projectId: row.project_id,
    clientId: row.client_id,
    status: row.status,
    canView: Boolean(row.can_view),
    canReuse: Boolean(row.can_reuse),
    statementData: parseJson(row.statement_data, {}),
    validFrom: row.valid_from,
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
  };
}

function mapSuspensionRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    scopeType: row.scope_type,
    projectId: row.project_id,
    clientId: row.client_id,
    reason: row.reason,
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

async function findUserById(userId) {
  const row = get(
    `SELECT id, email, full_name, account_status
     FROM users
     WHERE id = ?`,
    [userId],
  );
  if (!row) return null;

  const roleRows = all(
    `SELECT r.code, r.name
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ?
     ORDER BY r.code ASC`,
    [row.id],
  );

  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    accountStatus: row.account_status,
    roles: roleRows.map((r) => r.code),
    roleNames: roleRows.map((r) => r.name),
  };
}

async function findAuthorityStatement({ userId, source, projectId = null, clientId = null }) {
  const params = [userId, source];
  const conditions = ['user_id = ?', 'source = ?'];

  if (projectId) {
    params.push(projectId);
    conditions.push('project_id = ?');
  } else {
    conditions.push('project_id IS NULL');
  }

  if (clientId) {
    params.push(clientId);
    conditions.push('client_id = ?');
  } else {
    conditions.push('client_id IS NULL');
  }

  const row = get(
    `SELECT *
     FROM authority_statements
     WHERE ${conditions.join(' AND ')}
     ORDER BY updated_at DESC
     LIMIT 1`,
    params,
  );
  return row ? mapStatementRow(row) : null;
}

async function findActiveSuspensions({ userId, projectId = null, clientId = null }) {
  const scopeClauses = [`scope_type = 'USER'`];
  const params = [userId];

  if (projectId) {
    params.push(projectId);
    scopeClauses.push(`(scope_type = 'PROJECT_ASSIGNMENT' AND project_id = ?)`);
  }
  if (clientId) {
    params.push(clientId);
    scopeClauses.push(`(scope_type = 'CLIENT_AUTHORISATION' AND client_id = ?)`);
  }

  const rows = all(
    `SELECT *
     FROM suspensions
     WHERE user_id = ?
       AND status = 'ACTIVE'
       AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
       AND (${scopeClauses.join(' OR ')})
     ORDER BY created_at DESC`,
    params,
  );

  return rows.map(mapSuspensionRow);
}

async function createSuspension({
  userId,
  scopeType,
  projectId = null,
  clientId = null,
  reason,
  createdBy,
  expiresAt = null,
}) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO suspensions (id, user_id, scope_type, project_id, client_id, reason, status, created_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    [id, userId, scopeType, projectId, clientId, reason, createdBy, expiresAt],
  );
  const row = get('SELECT * FROM suspensions WHERE id = ?', [id]);
  return mapSuspensionRow(row);
}

module.exports = {
  findUserById,
  findAuthorityStatement,
  findActiveSuspensions,
  createSuspension,
};
