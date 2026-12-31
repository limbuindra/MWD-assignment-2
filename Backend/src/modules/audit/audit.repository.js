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

function mapAuditRow(row) {
  return {
    id: row.id,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    subjectUserId: row.subject_user_id,
    outcome: row.outcome,
    resource: row.resource,
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    metadata: parseJson(row.metadata, {}),
    createdAt: row.created_at,
  };
}

async function createAuditLog(entry) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO audit_log
       (id, event_type, actor_user_id, subject_user_id, outcome, resource, ip_address, user_agent, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      entry.eventType,
      entry.actorUserId || null,
      entry.subjectUserId || null,
      entry.outcome,
      entry.resource || null,
      entry.ipAddress || null,
      entry.userAgent || null,
      JSON.stringify(entry.metadata || {}),
    ],
  );
  const row = get('SELECT * FROM audit_log WHERE id = ?', [id]);
  return mapAuditRow(row);
}

async function listAuditLogs({
  eventType,
  outcome,
  actorUserId,
  subjectUserId,
  limit = 50,
  offset = 0,
}) {
  const conditions = [];
  const params = [];

  if (eventType) {
    params.push(eventType);
    conditions.push('event_type = ?');
  }
  if (outcome) {
    params.push(outcome);
    conditions.push('outcome = ?');
  }
  if (actorUserId) {
    params.push(actorUserId);
    conditions.push('actor_user_id = ?');
  }
  if (subjectUserId) {
    params.push(subjectUserId);
    conditions.push('subject_user_id = ?');
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const countRow = get(`SELECT COUNT(*) AS total FROM audit_log ${whereClause}`, params);
  const rows = all(
    `SELECT * FROM audit_log
     ${whereClause}
     ORDER BY created_at DESC, rowid DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return {
    total: Number(countRow?.total || 0),
    limit,
    offset,
    items: rows.map(mapAuditRow),
  };
}

module.exports = {
  createAuditLog,
  listAuditLogs,
};
