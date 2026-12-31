const crypto = require('node:crypto');
const { run } = require('../../config/db');

/**
 * Assignment (type model, figure 16): the work itself. Holds and bookings are the reservations
 * made for it, so its status survives when a specialist is replaced.
 */
function createAssignment({ projectId, specialistId, startAt, endAt, requiredCertTypes = [] }) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO assignments (id, project_id, specialist_id, start_at, end_at, required_cert_types)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, projectId, specialistId, startAt, endAt, JSON.stringify(requiredCertTypes)],
  );
  return id;
}

/** Keeps the evidence checked at this moment; later certificate changes do not alter it (BR10). */
function confirmAssignment(id, { specialistId, startAt, endAt, eligibility }) {
  run(
    `UPDATE assignments
     SET status = 'CONFIRMED', specialist_id = ?, start_at = ?, end_at = ?, eligibility_evidence = ?
     WHERE id = ?`,
    [
      specialistId,
      startAt,
      endAt,
      JSON.stringify({
        certificationRefs: eligibility.certificationRefs,
        checkedAt: new Date().toISOString(),
        interval: { start: startAt, end: endAt },
      }),
      id,
    ],
  );
}

/** A replacement waits for the client again, so earlier evidence no longer applies (A16). */
function reopenAssignment(id, specialistId) {
  run(
    `UPDATE assignments SET status = 'REQUESTED', specialist_id = ?, eligibility_evidence = NULL WHERE id = ?`,
    [specialistId, id],
  );
}

const cancelAssignment = (id) =>
  run(`UPDATE assignments SET status = 'CANCELLED' WHERE id = ?`, [id]);

/** Assignments whose only hold lapsed before anyone confirmed it. */
function cancelExpiredAssignments() {
  run(
    `UPDATE assignments SET status = 'CANCELLED'
     WHERE status = 'REQUESTED'
       AND id IN (SELECT assignment_id FROM booking_holds WHERE status = 'EXPIRED')
       AND id NOT IN (SELECT assignment_id FROM bookings WHERE assignment_id IS NOT NULL)`,
  );
}

module.exports = {
  createAssignment,
  confirmAssignment,
  reopenAssignment,
  cancelAssignment,
  cancelExpiredAssignments,
};
