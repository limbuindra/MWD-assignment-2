process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { createApp } = require('../src/app');
const { run, closeDb } = require('../src/config/db');
const { runMigrations } = require('../src/db/migrate');
const { seedAuth } = require('../src/db/seed');
const { seedDemo } = require('../src/db/seedDemo');

let server;
let base;
const tokens = {};
const users = {};

const ACCOUNTS = {
  engineer: 'field.engineer',
  manager: 'project.manager',
  author: 'knowledge.author',
  reviewer: 'reviewer',
  steward: 'knowledge.steward',
  specialist: 'specialist',
  partner: 'partner.user',
  client: 'client.rep',
  admin: 'security.admin',
  director: 'director',
};

async function call(who, method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

const day = (n, hour = 9) => {
  const d = new Date(Date.now() + n * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const SCOPE = { projectId: 'PRJ-001', clientId: 'CLT-001' };

before(async () => {
  runMigrations();
  await seedAuth();
  seedDemo();
  seedDemo(); // must be repeatable
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [key, name] of Object.entries(ACCOUNTS)) {
    const { status, data } = await call(null, 'POST', '/auth/login', {
      email: `${name}@example.com`,
      password: 'Password123!',
    });
    assert.equal(status, 200, key);
    tokens[key] = data.token;
    users[key] = data.user;
  }
});

after(() => {
  server.close();
  closeDb();
});

describe('Knowledge: review and publication', () => {
  let resourceId;
  let version;

  it('needs two independent approvals of the same content before publishing', async () => {
    const created = await call('steward', 'POST', '/knowledge/resources', {
      title: 'Scour monitoring',
      ...SCOPE,
      initialContent: 'Check the bed level after each flood.',
    });
    assert.equal(created.status, 201);
    resourceId = created.data.resource.id;
    version = created.data.initialVersion;
    const v = `/knowledge/versions/${version.id}`;

    assert.equal((await call('author', 'POST', `${v}/submit`)).status, 403);
    assert.equal((await call('steward', 'POST', `${v}/submit`)).status, 200);
    assert.equal((await call('steward', 'POST', `${v}/review`, { decision: 'APPROVE' })).status, 403);
    assert.equal(
      (await call('reviewer', 'POST', `${v}/review`, { decision: 'APPROVE', contentHash: 'old' }))
        .status,
      409,
    );
    assert.equal((await call('reviewer', 'POST', `${v}/review`, { decision: 'APPROVE' })).status, 201);
    assert.equal((await call('reviewer', 'POST', `${v}/review`, { decision: 'APPROVE' })).status, 409);

    const early = await call('steward', 'POST', `${v}/publish`);
    assert.equal(early.status, 409);
    assert.deepEqual(early.data.details, { approvals: 1, required: 2 });

    // The specialist is on PRJ-002 only until access to PRJ-001 is granted.
    assert.equal((await call('specialist', 'POST', `${v}/review`, { decision: 'APPROVE' })).status, 404);
    for (const [source, scopeId] of [
      ['PROJECT_SYSTEM', 'PRJ-001'],
      ['CLIENT_AUTHORISATION_LIST', 'CLT-001'],
    ]) {
      const granted = await call('admin', 'PUT', `/identity/users/${users.specialist.id}/authority`, {
        source,
        scopeId,
        status: 'ACTIVE',
      });
      assert.equal(granted.status, 200);
    }
    assert.equal(
      (await call('specialist', 'POST', `${v}/review`, { decision: 'APPROVE' })).status,
      201,
    );
    assert.equal((await call('steward', 'POST', `${v}/publish`)).status, 200);
  });

  it('withdraws a published version on a steward decision', async () => {
    const body = { versionId: version.id, reason: 'Superseded by client standard' };
    assert.equal((await call('engineer', 'POST', '/knowledge/withdrawals', body)).status, 403);
    // The partner's client authorisation is revoked, so the version stays hidden.
    assert.equal((await call('partner', 'POST', '/knowledge/withdrawals', body)).status, 404);
    const request = await call('steward', 'POST', '/knowledge/withdrawals', body);
    assert.equal(request.status, 201);
    const decided = await call(
      'steward',
      'POST',
      `/knowledge/withdrawals/${request.data.withdrawal.id}/decide`,
      { decision: 'ACCEPTED' },
    );
    assert.equal(decided.status, 200);
    const detail = await call('engineer', 'GET', `/knowledge/resources/${resourceId}/versions`);
    assert.equal(detail.data.versions[0].status, 'WITHDRAWN');
  });

  it('blocks adapting client material without reuse rights', async () => {
    const own = await call('engineer', 'POST', '/knowledge/resources', { title: 'Site notes' });
    const adapt = await call('engineer', 'POST', `/knowledge/resources/${own.data.resource.id}/versions`, {
      content: 'Adapted',
      parentVersionId: 'demo-kr-bearing-v2',
    });
    assert.equal(adapt.status, 403);
    const permitted = await call('manager', 'POST', `/knowledge/resources/${own.data.resource.id}/versions`, {
      content: 'Adapted',
      parentVersionId: 'demo-kr-bearing-v2',
    });
    assert.equal(permitted.status, 201);
  });

  it('hides out-of-scope and unpublished resources, including counts', async () => {
    const engineer = await call('engineer', 'GET', '/knowledge/resources');
    assert.ok(!engineer.data.items.some((r) => r.project_id === 'PRJ-002'));
    assert.equal(engineer.data.totalCount, engineer.data.items.length);
    assert.equal(
      (await call('engineer', 'GET', '/knowledge/resources/demo-kr-hv/versions')).status,
      404,
    );
    const client = await call('client', 'GET', '/knowledge/resources');
    assert.ok(!client.data.items.some((r) => r.id === 'demo-kr-ultrasonic'));
    const lone = await call('client', 'GET', '/knowledge/resources/demo-kr-lone/versions');
    assert.ok(lone.data.versions.every((v) => v.status === 'PUBLISHED'));
  });
});

describe('Bookings: holds, acceptance and replacement', () => {
  let bookingId;

  it('confirms a hold only when the client accepts', async () => {
    const hold = await call('manager', 'POST', '/bookings/holds', {
      specialistId: 'spec-002',
      ...SCOPE,
      startAt: day(20),
      endAt: day(22),
    });
    assert.equal(hold.status, 201);
    const h = `/bookings/holds/${hold.data.hold.id}`;
    assert.equal((await call('manager', 'POST', `${h}/confirm`)).status, 409);
    assert.equal(
      (await call('manager', 'POST', `${h}/client-decision`, { decision: 'ACCEPTED' })).status,
      403,
    );
    const accepted = await call('client', 'POST', `${h}/client-decision`, { decision: 'ACCEPTED' });
    assert.equal(accepted.status, 201);
    bookingId = accepted.data.booking.id;
  });

  it('refuses overlaps and offers the next free slot', async () => {
    const clash = await call('manager', 'POST', '/bookings/holds', {
      specialistId: 'spec-002',
      ...SCOPE,
      startAt: day(21),
      endAt: day(23),
    });
    assert.equal(clash.status, 409);
    assert.equal(clash.data.details.nextFree.startAt, day(22));
  });

  it('refuses a specialist whose certification does not cover the interval', async () => {
    run(`UPDATE certifications SET valid_until = ? WHERE specialist_id = 'spec-003'`, [day(10)]);
    const res = await call('manager', 'POST', '/bookings/holds', {
      specialistId: 'spec-003',
      ...SCOPE,
      startAt: day(9),
      endAt: day(12),
    });
    assert.equal(res.status, 409);
    assert.equal(res.data.details.certValid, false);
  });

  it('invalidates client acceptance when the specialist is replaced', async () => {
    const replaced = await call('manager', 'POST', `/bookings/${bookingId}/replace`, {
      newSpecialistId: 'spec-001',
      reason: 'Illness',
    });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.clientAcceptanceInvalidated, true);
    const again = await call('client', 'POST', `/bookings/${bookingId}/client-acceptance`, {});
    assert.equal(again.status, 201);
    assert.equal(
      (await call('client', 'POST', `/bookings/${bookingId}/client-acceptance`, {})).status,
      409,
    );
  });
});

describe('Inspections: offline submission, conflicts and signing', () => {
  const submit = (who, id, text, baseSubmissionId, submissionId = crypto.randomUUID()) =>
    call(who, 'POST', `/inspections/${id}/submissions`, {
      submissionId,
      baseSubmissionId,
      payload: { observations: text },
    });

  it('replays the same submission once and rejects a changed payload', async () => {
    const key = crypto.randomUUID();
    assert.equal((await submit('engineer', 'demo-insp-1', 'Dry', null, key)).status, 201);
    const replay = await submit('engineer', 'demo-insp-1', 'Dry', null, key);
    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotentReplay, true);
    assert.equal((await submit('engineer', 'demo-insp-1', 'Wet', null, key)).status, 409);
  });

  it('keeps both records on conflict and requires consolidation before signing', async () => {
    const other = await submit('engineer', 'demo-insp-1', 'Damp', null);
    assert.equal(other.data.submission.sync_status, 'CONFLICT');
    assert.equal((await call('engineer', 'POST', '/inspections/demo-insp-1/sign')).status, 409);

    const detail = await call('manager', 'GET', '/inspections/demo-insp-1');
    assert.equal(detail.data.unresolvedConflicts, 2);
    const merged = await call('manager', 'POST', '/inspections/demo-insp-1/consolidate', {
      summary: 'Damp patch confirmed',
      sourceRevisionIds: detail.data.revisions.map((r) => r.id),
    });
    assert.equal(merged.status, 201);
    assert.equal((await call('engineer', 'POST', '/inspections/demo-insp-1/sign')).status, 200);
    assert.equal((await submit('engineer', 'demo-insp-1', 'Late', null)).status, 409);
  });

  it('holds work submitted after a suspension until it is released', async () => {
    const suspended = await call('admin', 'POST', '/identity/suspend', {
      userId: users.engineer.id,
      scopeType: 'USER',
      reason: 'Investigation',
    });
    assert.equal(suspended.status, 201);
    const held = await submit('engineer', 'demo-insp-2', 'Offline note', 'demo-submission-1');
    assert.equal(held.data.submission.sync_status, 'HOLD_REVIEW');
    // The live token no longer grants any other new activity.
    assert.equal(
      (await call('engineer', 'POST', '/inspections', { title: 'New one', ...SCOPE })).status,
      403,
    );
    assert.equal((await call('engineer', 'GET', '/inspections')).data.totalCount, 0);
    const release = `/inspections/submissions/${held.data.submission.id}/release`;
    assert.equal((await call('engineer', 'POST', release)).status, 403);
    assert.equal((await call('manager', 'POST', release)).status, 200);

    const lifted = await call('admin', 'POST', `/identity/suspensions/${suspended.data.suspension.id}/lift`, {
      reason: 'Cleared',
    });
    assert.equal(lifted.status, 200);
    assert.ok((await call('engineer', 'GET', '/inspections')).data.totalCount > 0);
  });
});

describe('Governance', () => {
  it('limits reports, evidence, user administration and audit logs by role', async () => {
    assert.equal((await call('director', 'GET', '/reports')).status, 200);
    assert.equal((await call('engineer', 'GET', '/reports')).status, 403);
    assert.equal((await call('manager', 'GET', '/evidence/inspection/demo-insp-2')).status, 200);
    assert.equal((await call('partner', 'GET', '/evidence/inspection/demo-insp-2')).status, 403);
    assert.equal((await call('admin', 'GET', '/identity/users')).status, 200);
    assert.equal((await call('director', 'GET', '/identity/users')).status, 403);
    assert.equal((await call('admin', 'GET', '/audit/logs')).status, 200);
    assert.equal((await call('manager', 'GET', '/audit/logs')).status, 403);
  });

  it('stops administrators from changing their own access', async () => {
    const own = await call('admin', 'PUT', `/identity/users/${users.admin.id}/authority`, {
      source: 'PROJECT_SYSTEM',
      scopeId: 'PRJ-002',
      status: 'ACTIVE',
    });
    assert.equal(own.status, 403);
  });

  it('lets a specialist maintain their own profile', async () => {
    const res = await call('specialist', 'PUT', '/specialists/me', {
      skills: ['structural'],
      experienceYears: 13,
      homeOfficeId: 'OFF-ABZ',
      availabilityStatus: 'AVAILABLE',
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.specialist.id, 'spec-001');
    assert.equal((await call('engineer', 'GET', '/specialists/me')).status, 403);
  });
});
