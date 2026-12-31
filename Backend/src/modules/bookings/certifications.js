const crypto = require('node:crypto');
const { all, get, run } = require('../../config/db');

/** Certification (type model, figure 16) and the eligibility check that uses it (BR10). */

/**
 * Stands in for the external certification registry (UC16). It recognises references such as
 * "NDT-20418"; swap this object for a real client without touching the callers.
 */
const simulatedRegistry = {
  verify: ({ reference }) => (/^[A-Z]{2,6}-\d{3,}$/.test(reference) ? 'VERIFIED' : 'REJECTED'),
};

function listCertifications(specialistId) {
  return all(
    `SELECT id, cert_type AS certType, reference, valid_from AS validFrom,
            valid_until AS validUntil, verification_status AS verificationStatus
     FROM certifications WHERE specialist_id = ? ORDER BY cert_type, valid_until DESC`,
    [specialistId],
  );
}

/** Stored as pending first, so a registry failure never loses the submission. */
function submitCertification(specialistId, { certType, reference, validFrom, validUntil }, registry = simulatedRegistry) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO certifications (id, specialist_id, cert_type, reference, valid_from, valid_until)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, specialistId, certType, reference, validFrom, validUntil],
  );
  run('UPDATE certifications SET verification_status = ? WHERE id = ?', [
    registry.verify({ certType, reference }),
    id,
  ]);
  return get(
    'SELECT id, cert_type AS certType, verification_status AS verificationStatus FROM certifications WHERE id = ?',
    [id],
  );
}

/**
 * Checks a specialist for a whole interval. Every required type needs a verified certificate that
 * covers it; with none required, any one verified certificate must cover it.
 */
function checkEligibility(specialist, startIso, endIso, requiredCertTypes = []) {
  const covers = (c) =>
    c.verificationStatus === 'VERIFIED' &&
    (!c.validFrom || new Date(c.validFrom) <= new Date(startIso)) &&
    (!c.validUntil || new Date(c.validUntil) >= new Date(endIso));
  const covering = listCertifications(specialist.id).filter(covers);
  const matching = requiredCertTypes.map((type) =>
    covering.find((c) => c.certType.toLowerCase() === type.toLowerCase()),
  );
  const missingCertTypes = requiredCertTypes.filter((_, i) => !matching[i]);
  const certValid = requiredCertTypes.length ? !missingCertTypes.length : covering.length > 0;
  const available = specialist.availability_status === 'AVAILABLE';
  const experienced = Number(specialist.experience_years || 0) >= 1;
  return {
    eligible: available && certValid && experienced,
    available,
    certValid,
    experienced,
    missingCertTypes,
    certificationRefs: (requiredCertTypes.length ? matching.filter(Boolean) : covering).map((c) => c.id),
  };
}

module.exports = { listCertifications, submitCertification, checkEligibility };
