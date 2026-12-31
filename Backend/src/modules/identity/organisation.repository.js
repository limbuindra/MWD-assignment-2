const crypto = require('node:crypto');
const { all, get, run, transaction } = require('../../config/db');

/** Organisation, Office, Project, Affiliation and ProjectMembership (type model, figure 14). */

const listOrganisations = () => all('SELECT id, name, kind FROM organisations ORDER BY name');

const listOffices = () =>
  all('SELECT id, name, time_zone AS timeZone FROM offices ORDER BY name');

const listProjects = () =>
  all(
    `SELECT p.id, p.name, p.classification, p.competing_group_id AS competingGroupId,
            p.client_organisation_id AS clientOrganisationId, o.name AS clientName
     FROM projects p
     JOIN organisations o ON o.id = p.client_organisation_id
     ORDER BY p.id`,
  );

const findOrganisation = (id) => get('SELECT id, name, kind FROM organisations WHERE id = ?', [id]);

const findProject = (id) => get('SELECT id, name FROM projects WHERE id = ?', [id]);

function findAffiliation(userId) {
  return get(
    `SELECT a.organisation_id AS organisationId, o.name AS organisationName, o.kind,
            a.role, a.valid_from AS validFrom
     FROM affiliations a
     JOIN organisations o ON o.id = a.organisation_id
     WHERE a.user_id = ? AND a.valid_until IS NULL`,
    [userId],
  );
}

/** Ends the current affiliation and starts the new one, so earlier employers stay on record. */
function setAffiliation({ userId, organisationId, role }) {
  const current = findAffiliation(userId);
  if (current?.organisationId === organisationId && current.role === role) return current;
  const now = new Date().toISOString();
  run('UPDATE affiliations SET valid_until = ? WHERE user_id = ? AND valid_until IS NULL', [
    now,
    userId,
  ]);
  run(
    `INSERT INTO affiliations (id, user_id, organisation_id, role, valid_from)
     VALUES (?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), userId, organisationId, role, now],
  );
  return findAffiliation(userId);
}

const changeAffiliation = (input) => transaction(() => setAffiliation(input));

function listMemberships(userId) {
  return all(
    `SELECT m.project_id AS projectId, p.name AS projectName, m.role,
            m.valid_from AS validFrom, m.valid_until AS validUntil
     FROM project_memberships m
     JOIN projects p ON p.id = m.project_id
     WHERE m.user_id = ?
     ORDER BY m.valid_until IS NOT NULL, m.project_id, m.valid_from DESC`,
    [userId],
  );
}

/**
 * Brings dated memberships in line with what the project system last stated.
 * Statements are incoming claims; memberships are the history built from them.
 */
function reconcileMemberships(userId) {
  const now = new Date().toISOString();
  const active = new Map(
    all(
      `SELECT project_id, json_extract(statement_data, '$.projectRole') AS role
       FROM authority_statements
       WHERE user_id = ? AND source = 'PROJECT_SYSTEM' AND status = 'ACTIVE'
         AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`,
      [userId],
    ).map((s) => [s.project_id, s.role || 'Member']),
  );
  const open = all(
    'SELECT id, project_id FROM project_memberships WHERE user_id = ? AND valid_until IS NULL',
    [userId],
  );
  for (const m of open) {
    if (active.has(m.project_id)) active.delete(m.project_id);
    else run('UPDATE project_memberships SET valid_until = ? WHERE id = ?', [now, m.id]);
  }
  for (const [projectId, role] of active) {
    run(
      `INSERT INTO project_memberships (id, project_id, user_id, role, valid_from)
       VALUES (?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), projectId, userId, role, now],
    );
  }
}

module.exports = {
  listOrganisations,
  listOffices,
  listProjects,
  findOrganisation,
  findProject,
  findAffiliation,
  setAffiliation,
  changeAffiliation,
  listMemberships,
  reconcileMemberships,
};
