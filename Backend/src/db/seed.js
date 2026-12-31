const crypto = require('node:crypto');
const { get, run, transaction, closeDb } = require('../config/db');
const { hashPassword } = require('../utils/password');
const { ROLES, SEED_USERS } = require('./seeds/rolesAndUsers');
const {
  findAffiliation,
  reconcileMemberships,
  setAffiliation,
} = require('../modules/identity/organisation.repository');

const ORGANISATION_BY_EMPLOYMENT = { PARTNER: 'PTR-001', CLIENT: 'CLT-001' };

const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Password123!';

async function seedAuth() {
  const passwordHash = await hashPassword(DEFAULT_PASSWORD);

  transaction(() => {
    const roleIdByCode = new Map();

    for (const role of ROLES) {
      const existing = get('SELECT id FROM roles WHERE code = ?', [role.code]);
      if (existing) {
        run('UPDATE roles SET name = ?, description = ? WHERE id = ?', [
          role.name,
          role.description,
          existing.id,
        ]);
        roleIdByCode.set(role.code, existing.id);
      } else {
        const id = crypto.randomUUID();
        run(
          'INSERT INTO roles (id, code, name, description) VALUES (?, ?, ?, ?)',
          [id, role.code, role.name, role.description],
        );
        roleIdByCode.set(role.code, id);
      }
    }

    const userIdByEmail = new Map();

    for (const u of SEED_USERS) {
      const email = u.email.toLowerCase();
      const existing = get('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email]);
      let userId;

      if (existing) {
        userId = existing.id;
        run(
          `UPDATE users
           SET full_name = ?, password_hash = ?, account_status = ?, updated_at = datetime('now')
           WHERE id = ?`,
          [u.fullName, passwordHash, u.accountStatus, userId],
        );
      } else {
        userId = crypto.randomUUID();
        run(
          `INSERT INTO users (id, email, full_name, password_hash, account_status)
           VALUES (?, ?, ?, ?, ?)`,
          [userId, email, u.fullName, passwordHash, u.accountStatus],
        );
      }

      userIdByEmail.set(email, userId);

      for (const roleCode of u.roles) {
        run(
          'INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)',
          [userId, roleIdByCode.get(roleCode)],
        );
      }

      if (u.externalId) {
        const ext = get(
          'SELECT id FROM external_identities WHERE user_id = ? AND provider = ?',
          [userId, 'HR'],
        );
        if (ext) {
          run(
            'UPDATE external_identities SET external_subject_id = ?, metadata = ? WHERE id = ?',
            [u.externalId, JSON.stringify({ simulated: true }), ext.id],
          );
        } else {
          run(
            `INSERT INTO external_identities (id, user_id, provider, external_subject_id, metadata)
             VALUES (?, ?, 'HR', ?, ?)`,
            [crypto.randomUUID(), userId, u.externalId, JSON.stringify({ simulated: true })],
          );
        }
      }

      run('DELETE FROM authority_statements WHERE user_id = ?', [userId]);

      if (u.hr) {
        run(
          `INSERT INTO authority_statements
             (id, user_id, source, project_id, client_id, status, can_view, can_reuse, statement_data)
           VALUES (?, ?, 'HR', NULL, NULL, ?, 1, 1, ?)`,
          [
            crypto.randomUUID(),
            userId,
            u.hr.status,
            JSON.stringify({
              employmentType: u.hr.employmentType,
              department: u.hr.department,
              simulated: true,
            }),
          ],
        );
      }

      for (const pm of u.projects || []) {
        const activeFlag = pm.status === 'ACTIVE' ? 1 : 0;
        run(
          `INSERT INTO authority_statements
             (id, user_id, source, project_id, client_id, status, can_view, can_reuse, statement_data)
           VALUES (?, ?, 'PROJECT_SYSTEM', ?, NULL, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            userId,
            pm.projectId,
            pm.status,
            activeFlag,
            activeFlag,
            JSON.stringify({ projectRole: pm.projectRole, simulated: true }),
          ],
        );
      }

      for (const ca of u.clients || []) {
        run(
          `INSERT INTO authority_statements
             (id, user_id, source, project_id, client_id, status, can_view, can_reuse, statement_data, expires_at)
           VALUES (?, ?, 'CLIENT_AUTHORISATION_LIST', NULL, ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            userId,
            ca.clientId,
            ca.status,
            ca.canView ? 1 : 0,
            ca.canReuse ? 1 : 0,
            JSON.stringify({ clearanceLevel: ca.clearanceLevel, simulated: true }),
            ca.expiresAt || null,
          ],
        );
      }

      reconcileMemberships(userId);
      if (!findAffiliation(userId)) {
        setAffiliation({
          userId,
          organisationId: ORGANISATION_BY_EMPLOYMENT[u.hr?.employmentType] || 'ORG-ASTERION',
          role: ROLES.find((r) => r.code === u.roles[0]).name,
        });
      }
    }

    for (const u of SEED_USERS) {
      if (!u.suspension) continue;
      const userId = userIdByEmail.get(u.email.toLowerCase());
      const createdBy = userIdByEmail.get(u.suspension.createdByEmail.toLowerCase()) || null;
      const existing = get(
        `SELECT id FROM suspensions
         WHERE user_id = ? AND scope_type = ? AND status = 'ACTIVE' AND reason = ?`,
        [userId, u.suspension.scopeType, u.suspension.reason],
      );
      if (!existing) {
        run(
          `INSERT INTO suspensions (id, user_id, scope_type, project_id, client_id, reason, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
          [
            crypto.randomUUID(),
            userId,
            u.suspension.scopeType,
            u.suspension.projectId || null,
            u.suspension.clientId || null,
            u.suspension.reason,
            createdBy,
          ],
        );
      }
    }
  });

  console.log(`Seeded ${ROLES.length} roles and ${SEED_USERS.length} users into SQLite.`);
}

if (require.main === module) {
  seedAuth()
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exitCode = 1;
    })
    .finally(() => {
      closeDb();
    });
}

module.exports = { seedAuth };
