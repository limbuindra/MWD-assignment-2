const crypto = require('node:crypto');
const { Router } = require('express');
const { z } = require('zod');
const { all, get, run, transaction } = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const validate = require('../../middleware/validate.middleware');
const { requireAuth, requirePermission } = require('../../middleware/auth.middleware');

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

function checkEligibility(specialist, endMs) {
  const available = specialist.availability_status === 'AVAILABLE';
  const certValid = specialist.cert_valid_until
    ? new Date(specialist.cert_valid_until).getTime() >= endMs
    : true;
  const experienced = Number(specialist.experience_years || 0) >= 1;
  return {
    eligible: available && certValid && experienced,
    available,
    certValid,
    experienced,
  };
}

const listSpecialistsSchema = z.object({
  query: z.object({
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    skill: z.string().trim().optional(),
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

function createSpecialistsRouter() {
  const router = Router();

  router.get('/', requireAuth, validate(listSpecialistsSchema), (req, res, next) => {
    expireStaleHolds();
    const { from, to, skill = '' } = req.validated.query;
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
        id: s.id,
        fullName: s.full_name,
        email: s.email,
        skills: parseJsonArray(s.skills),
        experienceYears: s.experience_years,
        certifications: parseJsonArray(s.certifications),
        certValidUntil: s.cert_valid_until,
        availabilityStatus: s.availability_status,
        _raw: s,
      }))
      .filter((s) => {
        if (!skill) return true;
        return s.skills.some((k) => k.toLowerCase().includes(skill.toLowerCase()));
      })
      .map(({ _raw, ...pub }) => {
        const endMs = window ? window.endMs : Date.now();
        const eligibility = checkEligibility(_raw, endMs);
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

function createBookingsRouter(auditService) {
  const router = Router();

  router.post(
    '/holds',
    requireAuth,
    requirePermission('booking:create', 'booking:manage'),
    validate(holdSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const { specialistId, projectId = null, clientId = null, startAt, endAt, urgency } =
        req.validated.body;
      const specialist = get('SELECT * FROM specialists WHERE id = ?', [specialistId]);
      if (!specialist) {
        return next(ApiError.notFound('Specialist not found'));
      }

      const { startIso, endIso, endMs } = validateInterval(startAt, endAt);
      const eligibility = checkEligibility(specialist, endMs);
      if (!eligibility.eligible) {
        return next(ApiError.conflict('Specialist is not eligible for the requested interval (A15)', eligibility));
      }

      const holdHours = urgency === 'URGENT' ? 4 : 48;
      const expiresAt = new Date(Date.now() + holdHours * 60 * 60 * 1000).toISOString();
      const holdId = crypto.randomUUID();

      try {
        transaction(() => {
          if (hasOverlap(specialistId, startIso, endIso)) {
            throw ApiError.conflict('Requested interval overlaps an existing booking or active hold (IN09)');
          }
          run(
            `INSERT INTO booking_holds (id, specialist_id, requested_by, project_id, client_id, start_at, end_at, urgency, status, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
            [holdId, specialistId, req.user.sub, projectId, clientId, startIso, endIso, urgency, expiresAt],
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
      if (!hold) {
        return next(ApiError.notFound('Booking hold not found'));
      }
      if (hold.status !== 'ACTIVE') {
        return next(ApiError.conflict(`Hold is no longer active (${hold.status})`));
      }

      const bookingId = crypto.randomUUID();
      try {
        transaction(() => {
          if (hasOverlap(hold.specialist_id, hold.start_at, hold.end_at, null, hold.id)) {
            throw ApiError.conflict('Interval overlaps another active reservation (IN09)');
          }
          run(`UPDATE booking_holds SET status = 'CONFIRMED' WHERE id = ?`, [hold.id]);
          run(
            `INSERT INTO bookings (id, specialist_id, hold_id, booked_by, project_id, client_id, start_at, end_at, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
            [
              bookingId,
              hold.specialist_id,
              hold.id,
              req.user.sub,
              hold.project_id,
              hold.client_id,
              hold.start_at,
              hold.end_at,
            ],
          );
        });
      } catch (err) {
        return next(err);
      }

      const booking = get('SELECT * FROM bookings WHERE id = ?', [bookingId]);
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

  router.post(
    '/',
    requireAuth,
    requirePermission('booking:create', 'booking:manage'),
    validate(bookingSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const { specialistId, projectId = null, clientId = null, startAt, endAt, notes } =
        req.validated.body;
      const specialist = get('SELECT * FROM specialists WHERE id = ?', [specialistId]);
      if (!specialist) {
        return next(ApiError.notFound('Specialist not found'));
      }

      const { startIso, endIso, endMs } = validateInterval(startAt, endAt);
      const eligibility = checkEligibility(specialist, endMs);
      if (!eligibility.eligible) {
        return next(ApiError.conflict('Specialist is not eligible for the requested interval (A15)', eligibility));
      }

      const bookingId = crypto.randomUUID();
      try {
        transaction(() => {
          if (hasOverlap(specialistId, startIso, endIso)) {
            throw ApiError.conflict('Requested interval overlaps an existing active reservation (IN09)');
          }
          run(
            `INSERT INTO bookings (id, specialist_id, hold_id, booked_by, project_id, client_id, start_at, end_at, status, notes)
             VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
            [bookingId, specialistId, req.user.sub, projectId, clientId, startIso, endIso, notes],
          );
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
    requirePermission('booking:manage', 'booking:create'),
    validate(extendSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      if (!booking) {
        return next(ApiError.notFound('Booking not found'));
      }

      const { endIso: newEndIso, endMs: newEndMs } = validateInterval(booking.start_at, req.validated.body.newEndAt);
      if (newEndMs <= new Date(booking.end_at).getTime()) {
        return next(ApiError.badRequest('newEndAt must be later than current end_at'));
      }

      const specialist = get('SELECT * FROM specialists WHERE id = ?', [booking.specialist_id]);
      const eligibility = checkEligibility(specialist, newEndMs);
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
    requirePermission('booking:manage', 'booking:create'),
    validate(replaceSchema),
    async (req, res, next) => {
      expireStaleHolds();
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      if (!booking) {
        return next(ApiError.notFound('Booking not found'));
      }

      const { newSpecialistId, reason } = req.validated.body;
      const newSpecialist = get('SELECT * FROM specialists WHERE id = ?', [newSpecialistId]);
      if (!newSpecialist) {
        return next(ApiError.notFound('Replacement specialist not found'));
      }

      const endMs = new Date(booking.end_at).getTime();
      const eligibility = checkEligibility(newSpecialist, endMs);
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
    validate(clientAcceptanceSchema),
    async (req, res, next) => {
      const booking = get('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
      if (!booking) {
        return next(ApiError.notFound('Booking not found'));
      }

      const { acceptedByName, note } = req.validated.body;
      const acceptanceId = crypto.randomUUID();
      run(
        `INSERT INTO client_acceptances (id, booking_id, specialist_id, accepted_by, accepted_by_name, status, note)
         VALUES (?, ?, ?, ?, ?, 'ACCEPTED', ?)`,
        [
          acceptanceId,
          booking.id,
          booking.specialist_id,
          req.user.sub,
          acceptedByName || req.user.email,
          note,
        ],
      );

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
