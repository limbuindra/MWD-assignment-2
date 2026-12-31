const crypto = require('node:crypto');
const { Router } = require('express');
const { z } = require('zod');
const { all, get, run, transaction } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');
const { checkEligibility, listCertifications, submitCertification } = require('./certifications');
const {
  createAssignment,
  confirmAssignment,
  reopenAssignment,
  cancelAssignment,
  cancelExpiredAssignments,
} = require('./assignments');

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function expireStaleHolds() {
  run(
    `UPDATE booking_holds
     SET status = 'EXPIRED'
     WHERE status = 'ACTIVE' AND datetime(expires_at) <= datetime('now')`,
  );
  cancelExpiredAssignments();
}

function validateInterval(startAt, endAt) {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw ApiError.badRequest('startAt and endAt must be valid UTC ISO timestamps');
  }
  if (start.getTime() >= end.getTime()) {
    throw ApiError.badRequest('endAt must be strictly after startAt (A13 half-open interval)');
  }
  return { startIso: start.toISOString(), endIso: end.toISOString(), endMs: end.getTime() };
}

function hasOverlap(specialistId, startIso, endIso, excludeBookingId = null, excludeHoldId = null) {
  const bookingParams = [specialistId, endIso, startIso];
  let bookingSql = `
    SELECT id FROM bookings
    WHERE specialist_id = ?
      AND status = 'ACTIVE'
      AND datetime(start_at) < datetime(?)
      AND datetime(end_at) > datetime(?)`;
  if (excludeBookingId) {
    bookingSql += ' AND id != ?';
    bookingParams.push(excludeBookingId);
  }
  const overlappingBooking = get(`${bookingSql} LIMIT 1`, bookingParams);
  if (overlappingBooking) return true;

  const holdParams = [specialistId, endIso, startIso];
  let holdSql = `
    SELECT id FROM booking_holds
    WHERE specialist_id = ?
      AND status = 'ACTIVE'
      AND datetime(expires_at) > datetime('now')
      AND datetime(start_at) < datetime(?)
      AND datetime(end_at) > datetime(?)`;
  if (excludeHoldId) {
    holdSql += ' AND id != ?';
    holdParams.push(excludeHoldId);
  }
  const overlappingHold = get(`${holdSql} LIMIT 1`, holdParams);
  return Boolean(overlappingHold);
}

const MAX_SLOT_SEARCH_STEPS = 100;

/** Earliest gap of the same length at or after the requested start (process step 5). */
function findNextFree(specialistId, startIso, endIso) {
  const length = new Date(endIso).getTime() - new Date(startIso).getTime();
  let start = startIso;
  for (let i = 0; i < MAX_SLOT_SEARCH_STEPS; i += 1) {
    const end = new Date(new Date(start).getTime() + length).toISOString();
    const blocker = get(
      `SELECT MAX(end_at) AS end_at FROM (
         SELECT end_at FROM bookings
         WHERE specialist_id = ? AND status = 'ACTIVE'
           AND datetime(start_at) < datetime(?) AND datetime(end_at) > datetime(?)
         UNION ALL
         SELECT end_at FROM booking_holds
         WHERE specialist_id = ? AND status = 'ACTIVE' AND datetime(expires_at) > datetime('now')
           AND datetime(start_at) < datetime(?) AND datetime(end_at) > datetime(?)
       )`,
      [specialistId, end, start, specialistId, end, start],
    );
    if (!blocker?.end_at) return { startAt: start, endAt: end };
    start = blocker.end_at;
  }
  return null;
}

/**
 * Rechecks the hold, certification and overlaps, then converts the hold to a
 * booking in one transaction (process step 7). An invalid hold is released.
 */
function convertHold(holdId, { bookedBy, acceptance = null }) {
  const outcome = transaction(() => {
    const hold = get('SELECT * FROM booking_holds WHERE id = ?', [holdId]);
    if (hold.status !== 'ACTIVE') {
      throw ApiError.conflict(`Hold is no longer active (${hold.status})`);
    }
    const specialist = get('SELECT * FROM specialists WHERE id = ?', [hold.specialist_id]);
    const eligibility = checkEligibility(
      specialist,
      hold.start_at,
      hold.end_at,
      requiredCertTypes(hold.assignment_id),
    );
    if (
      !eligibility.eligible ||
      hasOverlap(hold.specialist_id, hold.start_at, hold.end_at, null, hold.id)
    ) {
      run(`UPDATE booking_holds SET status = 'RELEASED' WHERE id = ?`, [hold.id]);
      cancelAssignment(hold.assignment_id);
      return { released: true, eligibility };
    }

    const bookingId = crypto.randomUUID();
    run(`UPDATE booking_holds SET status = 'CONFIRMED' WHERE id = ?`, [hold.id]);
    run(
      `INSERT INTO bookings (id, specialist_id, hold_id, booked_by, project_id, client_id, start_at, end_at, status, assignment_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [
        bookingId,
        hold.specialist_id,
        hold.id,
        bookedBy || hold.requested_by,
        hold.project_id,
        hold.client_id,
        hold.start_at,
        hold.end_at,
        hold.assignment_id,
      ],
    );
    confirmAssignment(hold.assignment_id, {
      specialistId: hold.specialist_id,
      startAt: hold.start_at,
      endAt: hold.end_at,
      eligibility,
    });
    if (acceptance) {
      insertAcceptance({ bookingId, specialistId: hold.specialist_id, ...acceptance });
    }
    return { bookingId };
  });

  if (outcome.released) {
    throw ApiError.conflict(
      'The specialist is no longer eligible or free for this interval, so the hold was released',
      outcome.eligibility,
    );
  }
  return get('SELECT * FROM bookings WHERE id = ?', [outcome.bookingId]);
}

function insertAcceptance({ bookingId, specialistId, userId, name, note }) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO client_acceptances (id, booking_id, specialist_id, accepted_by, accepted_by_name, status, note)
     VALUES (?, ?, ?, ?, ?, 'ACCEPTED', ?)`,
    [id, bookingId, specialistId, userId, name, note],
  );
  return id;
}

function requiredCertTypes(assignmentId) {
  return parseJsonArray(
    get('SELECT required_cert_types FROM assignments WHERE id = ?', [assignmentId])
      ?.required_cert_types,
  );
}

function toPublicSpecialist(s) {
  const office = s.home_office_id
    ? get('SELECT id, name, time_zone AS timeZone FROM offices WHERE id = ?', [s.home_office_id])
    : null;
  return {
    id: s.id,
    fullName: s.full_name,
    email: s.email,
    skills: parseJsonArray(s.skills),
    experienceYears: s.experience_years,
    homeOffice: office,
    certifications: listCertifications(s.id),
    availabilityStatus: s.availability_status,
  };
}

const HOLD_NOT_FOUND = 'Booking hold not found';
const BOOKING_NOT_FOUND = 'Booking not found';

const listSpecialistsSchema = z.object({
  query: z.object({
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    skill: z.string().trim().optional(),
    certTypes: z.string().trim().max(400).optional(),
  }),
  body: z.any().optional(),
  params: z.any().optional(),
});

const holdSchema = z.object({
  body: z.object({
    specialistId: z.string().trim().min(1),
    projectId: z.string().trim().max(64).optional(),
    clientId: z.string().trim().max(64).optional(),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    urgency: z.enum(['STANDARD', 'URGENT']).default('STANDARD'),
    requiredCertTypes: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const bookingSchema = z.object({
  body: z.object({
    specialistId: z.string().trim().min(1),
    projectId: z.string().trim().max(64).optional(),
    clientId: z.string().trim().max(64).optional(),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    notes: z.string().trim().max(1000).default(''),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const extendSchema = z.object({
  body: z.object({
    newEndAt: z.string().datetime(),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const replaceSchema = z.object({
  body: z.object({
    newSpecialistId: z.string().trim().min(1),
    reason: z.string().trim().max(500).default('Specialist replaced'),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const clientAcceptanceSchema = z.object({
  body: z.object({
    acceptedByName: z.string().trim().min(2).max(150).optional(),
    note: z.string().trim().max(500).default(''),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const clientDecisionSchema = z.object({
  body: z.object({
    decision: z.enum(['ACCEPTED', 'REJECTED']),
    note: z.string().trim().max(500).default(''),
  }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const cancelSchema = z.object({
  body: z.object({ reason: z.string().trim().min(3).max(500) }),
  params: z.object({ id: z.string().trim().min(1) }),
  query: z.any().optional(),
});

const profileSchema = z.object({
  body: z.object({
    skills: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
    experienceYears: z.number().int().min(0).max(60),
    homeOfficeId: z.string().trim().min(1).max(64),
    availabilityStatus: z.enum(['AVAILABLE', 'UNAVAILABLE']),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

const certificationSchema = z.object({
  body: z.object({
    certType: z.string().trim().min(1).max(40),
    reference: z.string().trim().toUpperCase().min(3).max(40),
    validFrom: z.string().datetime(),
    validUntil: z.string().datetime(),
  }),
  query: z.any().optional(),
  params: z.any().optional(),
});

function createSpecialistsRouter(auditService, guard) {
  const router = Router();

  // UC16: specialists maintain their own certifications and availability.
  router.get('/me', requireAuth, requirePermission('specialist:maintain'), (req, res) => {
    const row = get('SELECT * FROM specialists WHERE LOWER(email) = LOWER(?)', [req.user.email]);
    return res.status(200).json({ specialist: row ? toPublicSpecialist(row) : null });
  });

  router.put(
    '/me',
    requireAuth,
    requirePermission('specialist:maintain'),
    validate(profileSchema),
    async (req, res, next) => {
      await guard.assertScope(req);
      const { skills, experienceYears, homeOfficeId, availabilityStatus } = req.validated.body;
      if (!get('SELECT id FROM offices WHERE id = ?', [homeOfficeId])) {
        return next(ApiError.badRequest('Choose one of the listed offices'));
      }
      const user = get('SELECT full_name, email FROM users WHERE id = ?', [req.user.sub]);
      const existing = get('SELECT id FROM specialists WHERE LOWER(email) = LOWER(?)', [user.email]);
      const id = existing?.id || crypto.randomUUID();
      const values = [
        req.user.sub,
        JSON.stringify(skills),
        experienceYears,
        homeOfficeId,
        availabilityStatus,
      ];

      if (existing) {
        run(
          `UPDATE specialists
           SET user_id = ?, skills = ?, experience_years = ?, home_office_id = ?,
               availability_status = ?
           WHERE id = ?`,
          [...values, id],
        );
      } else {
        run(
          `INSERT INTO specialists
             (user_id, skills, experience_years, home_office_id, availability_status,
              id, full_name, email)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [...values, id, user.full_name, user.email],
        );
      }

      await auditService.record({
        eventType: 'SPECIALIST_PROFILE_UPDATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `specialist:${id}`,
        metadata: { homeOfficeId, availabilityStatus },
      });
      return res
        .status(200)
        .json({ specialist: toPublicSpecialist(get('SELECT * FROM specialists WHERE id = ?', [id])) });
    },
  );

  router.post(
    '/me/certifications',
    requireAuth,
    requirePermission('specialist:maintain'),
    validate(certificationSchema),
    async (req, res, next) => {
      await guard.assertScope(req);
      const specialist = get('SELECT id FROM specialists WHERE LOWER(email) = LOWER(?)', [
        req.user.email,
      ]);
      if (!specialist) return next(ApiError.conflict('Add your profile before your certifications'));
      const { validFrom, validUntil } = req.validated.body;
      validateInterval(validFrom, validUntil);
      const certification = submitCertification(specialist.id, req.validated.body);
      await auditService.record({
        eventType: 'CERTIFICATION_SUBMITTED',
        actorUserId: req.user.sub,
        outcome: certification.verificationStatus === 'VERIFIED' ? 'SUCCESS' : 'DENY',
        resource: `specialist:${specialist.id}`,
        metadata: certification,
      });
      return res.status(201).json({ certification });
    },
  );

  router.get('/', requireAuth, validate(listSpecialistsSchema), (req, res, next) => {
    expireStaleHolds();
    const { from, to, skill = '', certTypes = '' } = req.validated.query;
    const required = certTypes.split(',').map((t) => t.trim()).filter(Boolean);
    let window = null;
    if (from && to) {
      try {
        window = validateInterval(from, to);
      } catch (err) {
        return next(err);
      }
    }

    const specialists = all('SELECT * FROM specialists ORDER BY full_name ASC')
      .map((s) => ({
        ...toPublicSpecialist(s),
        _raw: s,
      }))
      .filter((s) => {
        if (!skill) return true;
        return s.skills.some((k) => k.toLowerCase().includes(skill.toLowerCase()));
      })
      .map(({ _raw, ...pub }) => {
        const now = new Date().toISOString();
        const eligibility = checkEligibility(
          _raw,
          window?.startIso || now,
          window?.endIso || now,
          required,
        );
        const conflict = window ? hasOverlap(_raw.id, window.startIso, window.endIso) : false;
        return {
          ...pub,
          eligibility,
          hasConflict: conflict,
          bookable: eligibility.eligible && !conflict,
        };
      });

    return res.status(200).json({ totalCount: specialists.length, items: specialists });
  });

  return router;
}

function createBookingsRouter(auditService, guard) {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    requirePermission('booking:view', 'booking:create', 'booking:manage', 'client:authorise'),
    async (req, res) => {
      expireStaleHolds();
      const columns = `s.full_name AS specialist_name, s.email AS specialist_email`;
      const bookings = all(
        `SELECT b.*, ${columns}, u.full_name AS booked_by_name, g.status AS assignment_status,
                g.required_cert_types,
                EXISTS (SELECT 1 FROM client_acceptances a
                        WHERE a.booking_id = b.id AND a.specialist_id = b.specialist_id
                          AND a.status = 'ACCEPTED') AS client_accepted
         FROM bookings b
         JOIN specialists s ON s.id = b.specialist_id
         LEFT JOIN assignments g ON g.id = b.assignment_id
         LEFT JOIN users u ON u.id = b.booked_by
         ORDER BY b.start_at ASC`,
      );
      const holds = all(
        `SELECT h.*, ${columns}, u.full_name AS requested_by_name, g.required_cert_types
         FROM booking_holds h
         JOIN specialists s ON s.id = h.specialist_id
         LEFT JOIN assignments g ON g.id = h.assignment_id
         LEFT JOIN users u ON u.id = h.requested_by
         WHERE h.status = 'ACTIVE'
         ORDER BY h.expires_at ASC`,
      );
      const visibleBookings = (await guard.filterVisible(req, bookings)).map((b) => ({
        ...b,
        client_accepted: Boolean(b.client_accepted),
        required_cert_types: parseJsonArray(b.required_cert_types),
        acceptances: all(
          `SELECT a.*, s.full_name AS specialist_name
           FROM client_acceptances a
           JOIN specialists s ON s.id = a.specialist_id
           WHERE a.booking_id = ?
           ORDER BY a.created_at DESC, a.rowid DESC`,
          [b.id],
        ),
      }));
      return res
        .status(200)
        .json({
          bookings: visibleBookings,
          holds: (await guard.filterVisible(req, holds)).map((h) => ({
            ...h,
            required_cert_types: parseJsonArray(h.required_cert_types),
          })),
        });
    },
  );

  router.post(
    '/holds',
    requireAuth,
    requirePermission('booking:create', 'booking:manage'),
    validate(holdSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const { specialistId, projectId = null, clientId = null, startAt, endAt, urgency, requiredCertTypes: required } =
        req.validated.body;
      await guard.assertScope(req, { project_id: projectId, client_id: clientId });
      const specialist = get('SELECT * FROM specialists WHERE id = ?', [specialistId]);
      if (!specialist) {
        return next(ApiError.notFound('Specialist not found'));
      }

      const { startIso, endIso } = validateInterval(startAt, endAt);
      const eligibility = checkEligibility(specialist, startIso, endIso, required);
      if (!eligibility.eligible) {
        return next(ApiError.conflict('Specialist is not eligible for the requested interval (A15)', eligibility));
      }

      const holdHours = urgency === 'URGENT' ? 4 : 48;
      const expiresAt = new Date(Date.now() + holdHours * 60 * 60 * 1000).toISOString();
      const holdId = crypto.randomUUID();

      try {
        transaction(() => {
          if (hasOverlap(specialistId, startIso, endIso)) {
            throw ApiError.conflict(
              'Requested interval overlaps an existing booking or active hold (IN09)',
              { nextFree: findNextFree(specialistId, startIso, endIso) },
            );
          }
          run(
            `INSERT INTO booking_holds (id, specialist_id, requested_by, project_id, client_id, start_at, end_at, urgency, status, expires_at, assignment_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
            [
              holdId,
              specialistId,
              req.user.sub,
              projectId,
              clientId,
              startIso,
              endIso,
              urgency,
              expiresAt,
              createAssignment({
                projectId,
                specialistId,
                startAt: startIso,
                endAt: endIso,
                requiredCertTypes: required,
              }),
            ],
          );
        });
      } catch (err) {
        return next(err);
      }

      const hold = get('SELECT * FROM booking_holds WHERE id = ?', [holdId]);
      await auditService.record({
        eventType: 'BOOKING_HOLD_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `specialist:${specialistId}`,
        metadata: { holdId, urgency, expiresAt, startIso, endIso },
      });

      return res.status(201).json({ hold });
    },
  );

  router.post(
    '/holds/:id/confirm',
    requireAuth,
    requirePermission('booking:create', 'booking:manage'),
    async (req, res, next) => {
      expireStaleHolds();
      const hold = get('SELECT * FROM booking_holds WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, hold, HOLD_NOT_FOUND);
      if (hold.client_id) {
        return next(ApiError.conflict('The client must accept this specialist before it is confirmed'));
      }

      const booking = convertHold(hold.id, { bookedBy: req.user.sub });
      const bookingId = booking.id;
      await auditService.record({
        eventType: 'BOOKING_CONFIRMED_FROM_HOLD',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${bookingId}`,
        metadata: { holdId: hold.id },
      });

      return res.status(201).json({ booking });
    },
  );

  // UC08: the client representative accepts or rejects the named specialist on a hold.
  router.post(
    '/holds/:id/client-decision',
    requireAuth,
    requirePermission('client:authorise'),
    validate(clientDecisionSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const hold = get('SELECT * FROM booking_holds WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, hold, HOLD_NOT_FOUND);
      if (!hold.client_id) {
        return next(ApiError.conflict('This hold is internal and does not need client acceptance'));
      }

      const { decision, note } = req.validated.body;
      if (decision === 'REJECTED') {
        const released = run(
          `UPDATE booking_holds SET status = 'RELEASED' WHERE id = ? AND status = 'ACTIVE'`,
          [hold.id],
        );
        if (!released.changes) {
          return next(ApiError.conflict(`Hold is no longer active (${hold.status})`));
        }
        cancelAssignment(hold.assignment_id);
        await auditService.record({
          eventType: 'BOOKING_CLIENT_REJECTED',
          actorUserId: req.user.sub,
          outcome: 'DENY',
          resource: `specialist:${hold.specialist_id}`,
          metadata: { holdId: hold.id, note },
        });
        return res.status(200).json({ decision, booking: null });
      }

      const user = get('SELECT full_name FROM users WHERE id = ?', [req.user.sub]);
      const booking = convertHold(hold.id, {
        acceptance: { userId: req.user.sub, name: user.full_name, note },
      });
      await auditService.record({
        eventType: 'BOOKING_CLIENT_ACCEPTED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${booking.id}`,
        metadata: { holdId: hold.id, specialistId: hold.specialist_id },
      });
      return res.status(201).json({ decision, booking });
    },
  );

  router.post(
    '/holds/:id/release',
    requireAuth,
    requirePermission('booking:create', 'booking:manage'),
    async (req, res, next) => {
      expireStaleHolds();
      const hold = get('SELECT * FROM booking_holds WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, hold, HOLD_NOT_FOUND);
      const released = run(
        `UPDATE booking_holds SET status = 'RELEASED' WHERE id = ? AND status = 'ACTIVE'`,
        [hold.id],
      );
      if (!released.changes) {
        return next(ApiError.conflict(`Hold is no longer active (${hold.status})`));
      }
      cancelAssignment(hold.assignment_id);
      await auditService.record({
        eventType: 'BOOKING_HOLD_RELEASED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `specialist:${hold.specialist_id}`,
        metadata: { holdId: hold.id },
      });
      return res.status(200).json({ released: true });
    },
  );

  router.post(
    '/:id/cancel',
    requireAuth,
    requirePermission('booking:manage'),
    validate(cancelSchema),
    async (req, res, next) => {
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, booking, BOOKING_NOT_FOUND);
      const cancelled = run(
        `UPDATE bookings SET status = 'CANCELLED', updated_at = datetime('now')
         WHERE id = ? AND status = 'ACTIVE'`,
        [booking.id],
      );
      if (!cancelled.changes) return next(ApiError.conflict('Only active bookings can be cancelled'));
      cancelAssignment(booking.assignment_id);
      await auditService.record({
        eventType: 'BOOKING_CANCELLED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${booking.id}`,
        metadata: { reason: req.validated.body.reason },
      });
      return res
        .status(200)
        .json({ booking: get('SELECT * FROM bookings WHERE id = ?', [booking.id]) });
    },
  );

  router.post(
    '/',
    requireAuth,
    requirePermission('booking:create', 'booking:manage'),
    validate(bookingSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const { specialistId, projectId = null, clientId = null, startAt, endAt, notes } =
        req.validated.body;
      await guard.assertScope(req, { project_id: projectId, client_id: clientId });
      const specialist = get('SELECT * FROM specialists WHERE id = ?', [specialistId]);
      if (!specialist) {
        return next(ApiError.notFound('Specialist not found'));
      }

      const { startIso, endIso } = validateInterval(startAt, endAt);
      const eligibility = checkEligibility(specialist, startIso, endIso);
      if (!eligibility.eligible) {
        return next(ApiError.conflict('Specialist is not eligible for the requested interval (A15)', eligibility));
      }

      const bookingId = crypto.randomUUID();
      try {
        transaction(() => {
          if (hasOverlap(specialistId, startIso, endIso)) {
            throw ApiError.conflict('Requested interval overlaps an existing active reservation (IN09)');
          }
          const assignmentId = createAssignment({
            projectId,
            specialistId,
            startAt: startIso,
            endAt: endIso,
          });
          run(
            `INSERT INTO bookings (id, specialist_id, hold_id, booked_by, project_id, client_id, start_at, end_at, status, notes, assignment_id)
             VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
            [bookingId, specialistId, req.user.sub, projectId, clientId, startIso, endIso, notes, assignmentId],
          );
          // Client work stays requested until the client accepts the named specialist (BR13).
          if (!clientId) {
            confirmAssignment(assignmentId, { specialistId, startAt: startIso, endAt: endIso, eligibility });
          }
        });
      } catch (err) {
        return next(err);
      }

      const booking = get('SELECT * FROM bookings WHERE id = ?', [bookingId]);
      await auditService.record({
        eventType: 'BOOKING_CREATED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${bookingId}`,
        metadata: { specialistId, startIso, endIso },
      });

      return res.status(201).json({ booking });
    },
  );

  router.post(
    '/:id/extend',
    requireAuth,
    requirePermission('booking:manage'),
    validate(extendSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, booking, BOOKING_NOT_FOUND);
      if (booking.status !== 'ACTIVE') {
        return next(ApiError.conflict('This booking is no longer active'));
      }

      const { endIso: newEndIso, endMs: newEndMs } = validateInterval(booking.start_at, req.validated.body.newEndAt);
      if (newEndMs <= new Date(booking.end_at).getTime()) {
        return next(ApiError.badRequest('newEndAt must be later than current end_at'));
      }

      const specialist = get('SELECT * FROM specialists WHERE id = ?', [booking.specialist_id]);
      const eligibility = checkEligibility(
        specialist,
        booking.start_at,
        newEndIso,
        requiredCertTypes(booking.assignment_id),
      );
      if (!eligibility.eligible) {
        return next(ApiError.conflict('Specialist is not eligible for extended interval (A17)', eligibility));
      }

      try {
        transaction(() => {
          if (hasOverlap(booking.specialist_id, booking.start_at, newEndIso, booking.id)) {
            throw ApiError.conflict('Extension overlaps another active reservation (A17 / IN09)');
          }
          run(
            `UPDATE bookings SET end_at = ?, updated_at = datetime('now') WHERE id = ?`,
            [newEndIso, booking.id],
          );
          const { status } = get('SELECT status FROM assignments WHERE id = ?', [booking.assignment_id]);
          if (status === 'CONFIRMED') {
            confirmAssignment(booking.assignment_id, {
              specialistId: booking.specialist_id,
              startAt: booking.start_at,
              endAt: newEndIso,
              eligibility,
            });
          } else {
            run('UPDATE assignments SET end_at = ? WHERE id = ?', [newEndIso, booking.assignment_id]);
          }
        });
      } catch (err) {
        return next(err);
      }

      const updated = get('SELECT * FROM bookings WHERE id = ?', [booking.id]);
      await auditService.record({
        eventType: 'BOOKING_EXTENDED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${booking.id}`,
        metadata: { previousEndAt: booking.end_at, newEndAt: newEndIso },
      });

      return res.status(200).json({ booking: updated });
    },
  );

  router.post(
    '/:id/replace',
    requireAuth,
    requirePermission('booking:manage'),
    validate(replaceSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, booking, BOOKING_NOT_FOUND);
      if (booking.status !== 'ACTIVE') {
        return next(ApiError.conflict('This booking is no longer active'));
      }

      const { newSpecialistId, reason } = req.validated.body;
      if (newSpecialistId === booking.specialist_id) {
        return next(ApiError.badRequest('Choose a different specialist'));
      }
      const newSpecialist = get('SELECT * FROM specialists WHERE id = ?', [newSpecialistId]);
      if (!newSpecialist) {
        return next(ApiError.notFound('Replacement specialist not found'));
      }

      const eligibility = checkEligibility(
        newSpecialist,
        booking.start_at,
        booking.end_at,
        requiredCertTypes(booking.assignment_id),
      );
      if (!eligibility.eligible) {
        return next(ApiError.conflict('Replacement specialist is not eligible for this interval (A15)', eligibility));
      }

      let invalidatedCount = 0;
      try {
        transaction(() => {
          if (hasOverlap(newSpecialistId, booking.start_at, booking.end_at, booking.id)) {
            throw ApiError.conflict('Replacement specialist has an overlapping reservation (IN09)');
          }
          // A16: Replacing specialist invalidates current client acceptance while preserving history
          const inv = run(
            `UPDATE client_acceptances
             SET status = 'INVALIDATED'
             WHERE booking_id = ? AND status = 'ACCEPTED'`,
            [booking.id],
          );
          invalidatedCount = inv.changes || 0;

          run(
            `UPDATE bookings
             SET specialist_id = ?, notes = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [newSpecialistId, `${booking.notes ? `${booking.notes} | ` : ''}Replaced: ${reason}`, booking.id],
          );
          if (booking.client_id) reopenAssignment(booking.assignment_id, newSpecialistId);
          else {
            confirmAssignment(booking.assignment_id, {
              specialistId: newSpecialistId,
              startAt: booking.start_at,
              endAt: booking.end_at,
              eligibility,
            });
          }
        });
      } catch (err) {
        return next(err);
      }

      const updated = get('SELECT * FROM bookings WHERE id = ?', [booking.id]);
      const acceptanceHistory = all(
        'SELECT * FROM client_acceptances WHERE booking_id = ? ORDER BY created_at DESC',
        [booking.id],
      );
      await auditService.record({
        eventType: 'BOOKING_SPECIALIST_REPLACED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${booking.id}`,
        metadata: { previousSpecialistId: booking.specialist_id, newSpecialistId, invalidatedCount, reason },
      });

      return res.status(200).json({
        booking: updated,
        clientAcceptanceInvalidated: invalidatedCount > 0,
        acceptanceHistory,
      });
    },
  );

  router.post(
    '/:id/client-acceptance',
    requireAuth,
    requirePermission('client:authorise'),
    validate(clientAcceptanceSchema),
    async (req, res, next) => {
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      await guard.assertVisible(req, booking, BOOKING_NOT_FOUND);
      if (booking.status !== 'ACTIVE') {
        return next(ApiError.conflict('This booking is no longer active'));
      }

      const { acceptedByName, note } = req.validated.body;
      const alreadyAccepted = get(
        `SELECT id FROM client_acceptances
         WHERE booking_id = ? AND specialist_id = ? AND status = 'ACCEPTED'`,
        [booking.id, booking.specialist_id],
      );
      if (alreadyAccepted) {
        return next(ApiError.conflict('This specialist has already been accepted'));
      }
      // Certificates may have lapsed since the booking was made, so check again (BR10).
      const eligibility = checkEligibility(
        get('SELECT * FROM specialists WHERE id = ?', [booking.specialist_id]),
        booking.start_at,
        booking.end_at,
        requiredCertTypes(booking.assignment_id),
      );
      if (!eligibility.eligible) {
        return next(
          ApiError.conflict('This specialist is no longer eligible for these dates', eligibility),
        );
      }
      const acceptanceId = transaction(() => {
        confirmAssignment(booking.assignment_id, {
          specialistId: booking.specialist_id,
          startAt: booking.start_at,
          endAt: booking.end_at,
          eligibility,
        });
        return insertAcceptance({
          bookingId: booking.id,
          specialistId: booking.specialist_id,
          userId: req.user.sub,
          name: acceptedByName || req.user.email,
          note,
        });
      });

      const acceptance = get('SELECT * FROM client_acceptances WHERE id = ?', [acceptanceId]);
      await auditService.record({
        eventType: 'BOOKING_CLIENT_ACCEPTED',
        actorUserId: req.user.sub,
        outcome: 'SUCCESS',
        resource: `booking:${booking.id}`,
        metadata: { acceptanceId, specialistId: booking.specialist_id },
      });

      return res.status(201).json({ acceptance });
    },
  );

  return router;
}

module.exports = { createSpecialistsRouter, createBookingsRouter };
