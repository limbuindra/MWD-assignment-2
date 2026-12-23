const { pool, closeDb } = require('../config/db');
const { hashPassword } = require('../utils/password');
const { ROLES, SEED_USERS } = require('./seeds/rolesAndUsers');

const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Password123!';

async function seedAuth() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const roleIdByCode = new Map();
    for (const role of ROLES) {
      const { rows } = await client.query(
        `INSERT INTO roles (code, name, description)
         VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE
           SET name = EXCLUDED.name, description = EXCLUDED.description
         RETURNING id`,
        [role.code, role.name, role.description],
      );
      roleIdByCode.set(role.code, rows[0].id);
    }

    const passwordHash = await hashPassword(DEFAULT_PASSWORD);

    for (const u of SEED_USERS) {
      const { rows } = await client.query(
        `INSERT INTO users (email, full_name, password_hash, account_status)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               account_status = EXCLUDED.account_status,
               updated_at = NOW()
         RETURNING id`,
        [u.email.toLowerCase(), u.fullName, passwordHash, u.accountStatus],
      );
      const userId = rows[0].id;

      for (const roleCode of u.roles) {
        await client.query(
          `INSERT INTO user_roles (user_id, role_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [userId, roleIdByCode.get(roleCode)],
        );
      }
    }

    await client.query('COMMIT');
    console.log(`Seeded ${ROLES.length} roles and ${SEED_USERS.length} users.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await closeDb();
  }
}

seedAuth().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
