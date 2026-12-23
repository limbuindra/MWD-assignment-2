const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

async function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await scrypt(plainPassword, salt, KEY_LENGTH, SCRYPT_PARAMS);
  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

async function verifyPassword(plainPassword, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3) {
    return false;
  }

  const [, salt, keyHex] = parts;
  const expectedKey = Buffer.from(keyHex, 'hex');
  const derivedKey = await scrypt(plainPassword, salt, expectedKey.length, SCRYPT_PARAMS);

  if (derivedKey.length !== expectedKey.length) {
    return false;
  }
  return crypto.timingSafeEqual(derivedKey, expectedKey);
}

module.exports = {
  hashPassword,
  verifyPassword,
};
