const crypto = require('node:crypto');
const { get, all, run, transaction } = require('../../config/db');
const { setAffiliation } = require('../identity/organisation.repository');

const EXTERNAL_ROLES = ['PARTNER_USER', 'CLIENT_REPRESENTATIVE'];

function attachRoles(userRow, includePasswordHash = false) {
  if (!userRow) return null;

  const roleRows = all(
    `SELECT r.code, r.name
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ?
     ORDER BY r.code ASC`,
    [userRow.id],
  );

  const user = {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.full_name,
    accountStatus: userRow.account_status,
    roles: roleRows.map((r) => r.code),
    roleNames: roleRows.map((r) => r.name),
  };

  if (includePasswordHash) {
    user.passwordHash = userRow.password_hash;
  }

  return user;
}

async function findUserByEmailWithRoles(email) {
  const row = get(
    `SELECT id, email, full_name, password_hash, account_status
     FROM users
     WHERE LOWER(email) = LOWER(?)`,
    [email],
  );
  return attachRoles(row, true);
}

async function findUserByIdWithRoles(userId) {
  const row = get(
    `SELECT id, email, full_name, account_status
     FROM users
     WHERE id = ?`,
    [userId],
  );
  return attachRoles(row, false);
}

async function createUserWithRole({ email, fullName, passwordHash, roleCode = 'FIELD_ENGINEER' }) {
  return transaction(() => {
    const roleRow = get('SELECT id, code, name FROM roles WHERE code = ?', [roleCode]);
    if (!roleRow) {
      const err = new Error(`Role not found: ${roleCode}`);
      err.code = 'ROLE_NOT_FOUND';
      throw err;
    }

    const userId = crypto.randomUUID();
    const normalizedEmail = email.toLowerCase();

    run(
      `INSERT INTO users (id, email, full_name, password_hash, account_status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [userId, normalizedEmail, fullName, passwordHash],
    );

    run('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, roleRow.id]);

    run(
      `INSERT INTO external_identities (id, user_id, provider, external_subject_id, metadata)
       VALUES (?, ?, 'HR', ?, ?)`,
      [crypto.randomUUID(), userId, `SIGNUP-${userId.slice(0, 8)}`, JSON.stringify({ simulated: true })],
    );

    run(
      `INSERT INTO authority_statements
         (id, user_id, source, project_id, client_id, status, can_view, can_reuse, statement_data)
       VALUES (?, ?, 'HR', NULL, NULL, 'ACTIVE', 1, 1, ?)`,
      [crypto.randomUUID(), userId, JSON.stringify({ employmentType: 'EMPLOYEE', simulated: true })],
    );

    // Affiliation carries ownership rights, so outside organisations are set by an administrator.
    if (!EXTERNAL_ROLES.includes(roleRow.code)) {
      setAffiliation({ userId, organisationId: 'ORG-ASTERION', role: roleRow.name });
    }

    return {
      id: userId,
      email: normalizedEmail,
      fullName,
      accountStatus: 'ACTIVE',
      roles: [roleRow.code],
      roleNames: [roleRow.name],
    };
  });
}

async function listRoles() {
  return all(
    `SELECT code, name, description
     FROM roles
     ORDER BY name ASC`,
  );
}

module.exports = {
  findUserByEmailWithRoles,
  findUserByIdWithRoles,
  createUserWithRole,
  listRoles,
};
