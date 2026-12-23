const { query } = require('../../config/db');

function mapUserRow(row, includePasswordHash = false) {
  const user = {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    accountStatus: row.account_status,
    roles: Array.isArray(row.role_codes) ? row.role_codes.filter(Boolean) : [],
    roleNames: Array.isArray(row.role_names) ? row.role_names.filter(Boolean) : [],
  };
  if (includePasswordHash) {
    user.passwordHash = row.password_hash;
  }
  return user;
}

async function findUserByEmailWithRoles(email) {
  const { rows } = await query(
    `SELECT u.id, u.email, u.full_name, u.password_hash, u.account_status,
            COALESCE(array_agg(r.code ORDER BY r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS role_codes,
            COALESCE(array_agg(r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS role_names
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE LOWER(u.email) = LOWER($1)
     GROUP BY u.id`,
    [email],
  );
  return rows[0] ? mapUserRow(rows[0], true) : null;
}

async function findUserByIdWithRoles(userId) {
  const { rows } = await query(
    `SELECT u.id, u.email, u.full_name, u.account_status,
            COALESCE(array_agg(r.code ORDER BY r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS role_codes,
            COALESCE(array_agg(r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS role_names
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE u.id = $1
     GROUP BY u.id`,
    [userId],
  );
  return rows[0] ? mapUserRow(rows[0], false) : null;
}

module.exports = {
  findUserByEmailWithRoles,
  findUserByIdWithRoles,
};
