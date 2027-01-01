process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { createApp } = require('../src/app');
const { all, get, run, closeDb } = require('../src/config/db');
const { runMigrations } = require('../src/db/migrate');
const { seedAuth } = require('../src/db/seed');
const { seedDemo } = require('../src/db/seedDemo');
const { suppressGroup } = require('../src/modules/reports/reports.model');

let server;
let base;
const tokens = {};
const ids = {};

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

/** Calls and checks the status, returning the body. */
async function expectStatus(status, ...args) {
  const res = await call(...args);
  assert.equal(res.status, status, `${args.slice(0, 3).join(' ')}: ${JSON.stringify(res.data)}`);
  return res.data;
}

const day = (n, hour = 9) => {
  const d = new Date(Date.now() + n * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const SCOPE = { projectId: 'PRJ-001', clientId: 'CLT-001' };
const assignment = (id) => get('SELECT * FROM assignments WHERE id = ?', [id]);

before(async () => {
  runMigrations();
  await seedAuth();
  seedDemo();
  await seedAuth();
  seedDemo(); // both must be repeatable
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [key, name] of Object.entries(ACCOUNTS)) {
    const data = await expectStatus(200, null, 'POST', '/auth/login', {
      email: `${name}@example.com`,
      password: 'Password123!',
    });
    tokens[key] = data.token;
    ids[key] = data.user.id;
  }
});

after(() => {
  server.close();
  closeDb();
});

describe('Organisation, Office, Project, Affiliation and ProjectMembership', () => {
  it('shows people only the names of projects and clients they are on', async () => {
    const scopes = await expectStatus(200, 'engineer', 'GET', '/identity/scopes');
    assert.deepEqual(scopes.projects.map((p) => p.name), ['Metro Bridge Retrofit']);
    assert.deepEqual(scopes.clients.map((c) => c.name), ['Apex Group']);
    assert.equal(scopes.affiliation.organisationName, 'Asterion Global');
    await expectStatus(403, 'manager', 'GET', '/identity/directory');
    const directory = await expectStatus(200, 'admin', 'GET', '/identity/directory');
    assert.equal(directory.projects.length, 2);
    assert.equal((await expectStatus(200, 'engineer', 'GET', '/identity/offices')).items.length, 8);
  });

  it('keeps dated memberships in step with the project system', async () => {
    const path = `/identity/users/${ids.engineer}/authority`;
    const change = { source: 'PROJECT_SYSTEM', scopeId: 'PRJ-002' };
    await expectStatus(404, 'admin', 'PUT', path, { ...change, scopeId: 'PRJ-999', status: 'ACTIVE' });
    for (const status of ['ACTIVE', 'ACTIVE', 'REVOKED', 'ACTIVE', 'REVOKED']) {
      await expectStatus(200, 'admin', 'PUT', path, { ...change, status });
    }
    const history = all(
      `SELECT valid_until FROM project_memberships WHERE user_id = ? AND project_id = 'PRJ-002'`,
      [ids.engineer],
    );
    assert.equal(history.length, 2);
    assert.ok(history.every((m) => m.valid_until));
  });

  it('keeps earlier affiliations when someone changes organisation', async () => {
    const path = `/identity/users/${ids.engineer}/affiliation`;
    await expectStatus(403, 'admin', 'PUT', `/identity/users/${ids.admin}/affiliation`, {
      organisationId: 'PTR-001',
      role: 'Partner User',
    });
    await expectStatus(404, 'admin', 'PUT', path, { organisationId: 'NOPE', role: 'Engineer' });
    await expectStatus(200, 'admin', 'PUT', path, { organisationId: 'PTR-001', role: 'Engineer' });
    await expectStatus(200, 'admin', 'PUT', path, { organisationId: 'ORG-ASTERION', role: 'Engineer' });
    const rows = all('SELECT valid_until FROM affiliations WHERE user_id = ?', [ids.engineer]);
    assert.equal(rows.length, 3);
    assert.equal(rows.filter((r) => !r.valid_until).length, 1);
  });

  it('gives a self-registered partner no organisation until an administrator adds one', async () => {
    for (const [role, organisation] of [['PARTNER_USER', null], ['KNOWLEDGE_AUTHOR', 'ORG-ASTERION']]) {
      const email = `${role.toLowerCase()}@new.example.com`;
      await expectStatus(201, null, 'POST', '/auth/register', {
        fullName: 'New Person',
        email,
        password: 'Password123!',
        roleCode: role,
      });
      const row = get(
        `SELECT a.organisation_id FROM users u
         LEFT JOIN affiliations a ON a.user_id = u.id WHERE u.email = ?`,
        [email],
      );
      assert.equal(row.organisation_id, organisation);
    }
  });
});

describe('Sign-up', () => {
  it('does not offer or accept administrator and director roles', async () => {
    const { roles } = await expectStatus(200, null, 'GET', '/auth/roles');
    assert.equal(roles.length, 8);
    for (const roleCode of ['SECURITY_ADMINISTRATOR', 'DIRECTOR']) {
      assert.ok(!roles.some((r) => r.code === roleCode));
      for (const path of ['/auth/register', '/auth/signup']) {
        const email = 'sneaky@new.example.com';
        const body = { fullName: 'New Person', email, password: 'Password123!', roleCode };
        await expectStatus(400, null, 'POST', path, body);
        assert.equal(get('SELECT id FROM users WHERE email = ?', [email]), null);
      }
    }
  });
});

describe('Variant and Derivation', () => {
  it('keeps one version in effect per variant, and refuses duplicate conditions', async () => {
    const { resource, initialVersion } = await expectStatus(201, 'author', 'POST', '/knowledge/resources', {
      title: 'Crane checks',
      ...SCOPE,
      initialContent: 'Check the hook.',
    });
    const variants = `/knowledge/resources/${resource.id}/variants`;
    await expectStatus(409, 'author', 'POST', variants, { name: 'Same as general' });
    const { variant } = await expectStatus(201, 'author', 'POST', variants, {
      name: 'Offshore',
      equipmentConfiguration: 'Pedestal crane',
    });
    const versions = `/knowledge/resources/${resource.id}/versions`;
    await expectStatus(400, 'author', 'POST', versions, { content: 'Which variant?' });

    await publish(initialVersion.id);
    const derived = await expectStatus(201, 'author', 'POST', versions, {
      content: 'Check the hook and the slew ring.',
      parentVersionId: initialVersion.id,
      variantId: variant.id,
    });
    await publish(derived.version.id);

    const detail = await expectStatus(200, 'engineer', 'GET', versions);
    assert.equal(detail.versions.filter((v) => v.is_current_effective).length, 2);
    const [offshore] = detail.versions.filter((v) => v.variant_id === variant.id);
    assert.equal(offshore.derivedFrom[0].type, 'ADAPTATION');
    assert.equal(offshore.derivedFrom[0].versionId, initialVersion.id);

    // A later version of the same variant is a revision, and replaces only that variant.
    const revision = await expectStatus(201, 'author', 'POST', versions, {
      content: 'Check the hook, the slew ring and the limits.',
      variantId: variant.id,
    });
    await publish(revision.version.id);
    const after = await expectStatus(200, 'engineer', 'GET', versions);
    assert.deepEqual(
      after.versions.filter((v) => v.is_current_effective).map((v) => v.id).sort(),
      [initialVersion.id, revision.version.id].sort(),
    );
    assert.equal(after.versions.find((v) => v.id === revision.version.id).derivedFrom.length, 0);
  });
});

async function publish(versionId) {
  const v = `/knowledge/versions/${versionId}`;
  await expectStatus(200, 'author', 'POST', `${v}/submit`);
  await expectStatus(201, 'reviewer', 'POST', `${v}/review`, { decision: 'APPROVE' });
  await expectStatus(201, 'steward', 'POST', `${v}/review`, { decision: 'APPROVE' });
  await expectStatus(200, 'steward', 'POST', `${v}/publish`);
}

describe('ResourceContribution and UsageRestriction', () => {
  it('stops contributors reviewing, even when they are not the author', async () => {
    const { initialVersion: v } = await expectStatus(201, 'author', 'POST', '/knowledge/resources', {
      title: 'Joint method',
      ...SCOPE,
      initialContent: 'Method',
    });
    const contributions = `/knowledge/versions/${v.id}/contributions`;
    await expectStatus(400, 'author', 'POST', contributions, {
      sectionRef: 'Appendix',
      ownerOrganisationId: 'CLT-002',
    });
    await expectStatus(201, 'author', 'POST', contributions, {
      sectionRef: 'Section 2',
      ownerOrganisationId: 'ORG-ASTERION',
      contributorEmail: 'reviewer@example.com',
    });
    await expectStatus(200, 'author', 'POST', `/knowledge/versions/${v.id}/submit`);
    await expectStatus(403, 'reviewer', 'POST', `/knowledge/versions/${v.id}/review`, {
      decision: 'APPROVE',
    });
    await expectStatus(409, 'author', 'POST', contributions, {
      sectionRef: 'Late',
      ownerOrganisationId: 'PTR-001',
    });
  });

  it('keeps client material out of shared guidance and names the section', async () => {
    const source = await expectStatus(201, 'author', 'POST', '/knowledge/resources', {
      title: 'Site method',
      ...SCOPE,
      initialContent: 'Method with appendix',
    });
    const { id } = await expectStatus(
      201,
      'author',
      'POST',
      `/knowledge/versions/${source.initialVersion.id}/contributions`,
      { sectionRef: 'Appendix C', ownerOrganisationId: 'CLT-001' },
    );
    const restrictions = `/knowledge/contributions/${id}/restrictions`;
    await expectStatus(403, 'author', 'POST', restrictions, { kind: 'NO_INCORPORATION' });
    await expectStatus(201, 'client', 'POST', restrictions, { kind: 'NO_INCORPORATION' });
    // It belongs on the client's own project, so publishing there is still allowed.
    await publish(source.initialVersion.id);

    const shared = await expectStatus(201, 'author', 'POST', '/knowledge/resources', {
      title: 'Shared lessons',
    });
    const adapt = await expectStatus(
      409,
      'author',
      'POST',
      `/knowledge/resources/${shared.resource.id}/versions`,
      { content: 'Copied', parentVersionId: source.initialVersion.id },
    );
    assert.match(adapt.error, /Appendix C/);
    const direct = { title: 'Copy for all', initialContent: 'x', parentVersionId: source.initialVersion.id };
    await expectStatus(409, 'author', 'POST', '/knowledge/resources', direct);
    assert.equal(get(`SELECT id FROM knowledge_resources WHERE title = 'Copy for all'`), null);
    const sameClient = await expectStatus(201, 'author', 'POST', '/knowledge/resources', {
      ...direct,
      ...SCOPE,
      derivationType: 'TRANSLATION',
    });
    const translated = await expectStatus(
      200,
      'author',
      'GET',
      `/knowledge/resources/${sameClient.resource.id}/versions`,
    );
    assert.equal(translated.versions[0].derivedFrom[0].type, 'TRANSLATION');

    run(`UPDATE usage_restrictions SET valid_until = ? WHERE contribution_id = ?`, [day(-1), id]);
    const allowed = await expectStatus(
      201,
      'author',
      'POST',
      `/knowledge/resources/${shared.resource.id}/versions`,
      { content: 'Copied', parentVersionId: source.initialVersion.id },
    );
    // Ownership follows the text, but the client's name is not shown to all staff.
    const detail = await expectStatus(
      200,
      'manager',
      'GET',
      `/knowledge/resources/${shared.resource.id}/versions`,
    );
    const carried = detail.versions[0].contributions.find((c) => c.sectionRef === 'Appendix C');
    assert.equal(carried.ownerName, 'Restricted organisation');
    assert.equal(carried.ownerOrganisationId, null);

    run(`UPDATE usage_restrictions SET valid_until = NULL WHERE contribution_id = ?`, [id]);
    await expectStatus(201, 'steward', 'POST', `/knowledge/contributions/${carried.id}/restrictions`, {
      kind: 'NO_INCORPORATION',
    });
    await expectStatus(409, 'author', 'POST', `/knowledge/versions/${allowed.version.id}/submit`);
    await expectStatus(403, 'author', 'DELETE', `/knowledge/contributions/${carried.id}`);
    await expectStatus(200, 'steward', 'DELETE', `/knowledge/contributions/${carried.id}`);
    await expectStatus(200, 'author', 'POST', `/knowledge/versions/${allowed.version.id}/submit`);
  });

  it('lets an organisation withdraw only what it owns', async () => {
    const reason = 'Our contract has ended';
    const { withdrawal } = await expectStatus(201, 'partner', 'POST', '/knowledge/withdrawals', {
      versionId: 'demo-kr-lone-v1',
      reason,
    });
    const linked = all(
      `SELECT c.section_ref FROM withdrawal_contributions w
       JOIN resource_contributions c ON c.id = w.contribution_id WHERE w.withdrawal_id = ?`,
      [withdrawal.id],
    );
    assert.deepEqual(linked.map((c) => c.section_ref), ['Escalation steps']);
    run(`DELETE FROM resource_contributions WHERE version_id = 'demo-kr-hv-v1'`);
    run(
      `INSERT INTO resource_contributions (id, version_id, section_ref, owner_organisation_id)
       VALUES ('hv-client', 'demo-kr-hv-v1', 'Whole document', 'CLT-002')`,
    );
    await expectStatus(403, 'steward', 'POST', '/knowledge/withdrawals', {
      versionId: 'demo-kr-hv-v1',
      reason,
    });
  });
});

describe('Certification', () => {
  it('checks each certificate with the registry and requires the named types', async () => {
    const path = '/specialists/me/certifications';
    const dates = { validFrom: day(-30), validUntil: day(300) };
    const good = await expectStatus(201, 'specialist', 'POST', path, {
      certType: 'NDT-L3',
      reference: 'NDT-20418',
      ...dates,
    });
    assert.equal(good.certification.verificationStatus, 'VERIFIED');
    const bad = await expectStatus(201, 'specialist', 'POST', path, {
      certType: 'HV-AP',
      reference: 'unknown',
      ...dates,
    });
    assert.equal(bad.certification.verificationStatus, 'REJECTED');
    await expectStatus(400, 'specialist', 'POST', path, {
      certType: 'HV-AP',
      reference: 'HV-1000',
      validFrom: day(10),
      validUntil: day(5),
    });
    await expectStatus(403, 'engineer', 'POST', path, { certType: 'X', reference: 'AB-123', ...dates });

    const hold = { specialistId: 'spec-001', ...SCOPE, startAt: day(30), endAt: day(31) };
    const refused = await expectStatus(409, 'manager', 'POST', '/bookings/holds', {
      ...hold,
      requiredCertTypes: ['NDT-L3', 'HV-AP'],
    });
    assert.deepEqual(refused.details.missingCertTypes, ['HV-AP']);
    const window = `from=${day(30)}&to=${day(31)}`;
    const list = await expectStatus(200, 'manager', 'GET', `/specialists?${window}&certTypes=HV-AP`);
    assert.equal(list.items.find((s) => s.id === 'spec-001').bookable, false);
  });
});

describe('Assignment', () => {
  const place = (from, extra = {}) =>
    expectStatus(201, 'manager', 'POST', '/bookings/holds', {
      specialistId: 'spec-001',
      ...SCOPE,
      startAt: day(from),
      endAt: day(from + 1),
      ...extra,
    });

  it('moves from requested to confirmed and keeps the certificates checked', async () => {
    const { hold } = await place(40, { requiredCertTypes: ['CEng'] });
    assert.equal(assignment(hold.assignment_id).status, 'REQUESTED');
    const { booking } = await expectStatus(
      201,
      'client',
      'POST',
      `/bookings/holds/${hold.id}/client-decision`,
      { decision: 'ACCEPTED' },
    );
    assert.equal(booking.assignment_id, hold.assignment_id);
    const confirmed = assignment(hold.assignment_id);
    assert.equal(confirmed.status, 'CONFIRMED');
    const evidence = JSON.parse(confirmed.eligibility_evidence);
    assert.equal(evidence.certificationRefs.length, 1);

    const extended = await expectStatus(200, 'manager', 'POST', `/bookings/${booking.id}/extend`, {
      newEndAt: day(43),
    });
    assert.equal(assignment(hold.assignment_id).end_at, extended.booking.end_at);

    // The replacement lacks the required certificate, then one is recorded and the client must agree.
    const replace = { newSpecialistId: 'spec-002', reason: 'Illness' };
    await expectStatus(409, 'manager', 'POST', `/bookings/${booking.id}/replace`, replace);
    run(
      `INSERT INTO certifications (id, specialist_id, cert_type, valid_until, verification_status)
       VALUES ('c-extra', 'spec-002', 'CEng', ?, 'VERIFIED')`,
      [day(400)],
    );
    await expectStatus(200, 'manager', 'POST', `/bookings/${booking.id}/replace`, replace);
    assert.equal(assignment(hold.assignment_id).status, 'REQUESTED');
    assert.equal(assignment(hold.assignment_id).eligibility_evidence, null);

    run(`UPDATE certifications SET verification_status = 'REJECTED' WHERE id = 'c-extra'`);
    await expectStatus(409, 'client', 'POST', `/bookings/${booking.id}/client-acceptance`, {});
    run(`UPDATE certifications SET verification_status = 'VERIFIED' WHERE id = 'c-extra'`);
    await expectStatus(201, 'client', 'POST', `/bookings/${booking.id}/client-acceptance`, {});
    assert.equal(assignment(hold.assignment_id).status, 'CONFIRMED');
    assert.equal(assignment(hold.assignment_id).specialist_id, 'spec-002');

    await expectStatus(200, 'manager', 'POST', `/bookings/${booking.id}/cancel`, { reason: 'Postponed' });
    assert.equal(assignment(hold.assignment_id).status, 'CANCELLED');
  });

  it('cancels when a hold is rejected, released or runs out', async () => {
    const rejected = (await place(50)).hold;
    await expectStatus(200, 'client', 'POST', `/bookings/holds/${rejected.id}/client-decision`, {
      decision: 'REJECTED',
    });
    const released = (await place(52)).hold;
    await expectStatus(200, 'manager', 'POST', `/bookings/holds/${released.id}/release`);
    const expired = (await place(54)).hold;
    run('UPDATE booking_holds SET expires_at = ? WHERE id = ?', [day(-1), expired.id]);
    await expectStatus(200, 'manager', 'GET', '/bookings');
    for (const hold of [rejected, released, expired]) {
      assert.equal(assignment(hold.assignment_id).status, 'CANCELLED');
    }
  });
});

describe('Report', () => {
  const visible = (cells) => cells.filter((c) => !c.suppressed).map((c) => c.label);
  const group = (...counts) =>
    suppressGroup('g', 'total', counts.map((count, i) => ({ label: `c${i}`, count })));

  it('hides small groups and anything that would reveal them', () => {
    assert.deepEqual(visible(group(10, 8)), ['c0', 'c1', 'total']);
    assert.deepEqual(visible(group(10, 8, 2)), ['c0', 'total']); // c1 hidden so c2 cannot be found
    assert.deepEqual(visible(group(10, 1, 0)), ['total']); // 1 + 0 would still reveal a small sum
    assert.deepEqual(visible(group(9, 3)), ['total']);
    assert.deepEqual(visible(group(2, 1)), []);
    assert.ok(group(2, 1).every((c) => c.count === null));
  });

  it('releases a finished month once and never changes it', async () => {
    const now = new Date();
    const month = (offset) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
    await expectStatus(403, 'partner', 'POST', '/reports', { month: month(-1) });
    await expectStatus(400, 'director', 'POST', '/reports', { month: month(0) });
    await expectStatus(400, 'director', 'POST', '/reports', { month: '2026-13' });
    const first = await expectStatus(201, 'director', 'POST', '/reports', { month: month(-1) });
    assert.equal(first.report.minimumGroupSize, 5);
    assert.equal(first.report.cells.find((c) => c.label === 'Times reused').count, 6);
    run(`UPDATE inspections SET status = 'DRAFT' WHERE id = 'demo-insp-span-1'`);
    const second = await expectStatus(200, 'manager', 'POST', '/reports', { month: month(-1) });
    assert.deepEqual(second.report, first.report);
  });
});
