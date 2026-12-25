process.env.NODE_ENV = 'test';
process.env.PORT = '5055';
process.env.SQLITE_DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { Duplex } = require('node:stream');

const { createApp } = require('../src/app');
const { hashPassword } = require('../src/utils/password');
const { ROLE_PERMISSION_MAP } = require('../src/config/permissions');
const { ROLES, SEED_USERS, SAMPLE_RESOURCES } = require('../src/db/seeds/rolesAndUsers');

const DEMO_PASSWORD = 'Password123!';

function invokeApp(app, { method = 'GET', path, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const socket = new Duplex({ read() {}, write(_c, _e, cb) { cb(); } });
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = path;
    req.headers = {
      host: 'localhost',
      'user-agent': 'module1-test',
      ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = (c, e, cb) => { if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, e)); return origWrite(c, e, cb); };
    res.end = (c, e, cb) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, e));
      origEnd(c, e, cb);
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : null });
    };
    res.on('error', reject);
    app.handle(req, res);
    if (payload) req.push(payload);
    req.push(null);
  });
}

async function createInMemoryStores() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const roleByCode = new Map(ROLES.map((r) => [r.code, r]));
  const usersById = new Map();
  const usersByEmail = new Map();
  const statements = [];
  const suspensions = [];
  const auditLogs = [];

  for (const seed of SEED_USERS) {
    const id = crypto.randomUUID();
    const user = {
      id,
      email: seed.email.toLowerCase(),
      fullName: seed.fullName,
      passwordHash,
      accountStatus: seed.accountStatus,
      roles: [...seed.roles],
      roleNames: seed.roles.map((code) => roleByCode.get(code).name),
    };
    usersById.set(id, user);
    usersByEmail.set(user.email, user);

    if (seed.hr) {
      statements.push({
        userId: id,
        source: 'HR',
        projectId: null,
        clientId: null,
        status: seed.hr.status,
        canView: true,
        canReuse: true,
        statementData: seed.hr,
        expiresAt: null,
      });
    }
    for (const pm of seed.projects || []) {
      statements.push({
        userId: id,
        source: 'PROJECT_SYSTEM',
        projectId: pm.projectId,
        clientId: null,
        status: pm.status,
        canView: pm.status === 'ACTIVE',
        canReuse: pm.status === 'ACTIVE',
        statementData: pm,
        expiresAt: null,
      });
    }
    for (const ca of seed.clients || []) {
      statements.push({
        userId: id,
        source: 'CLIENT_AUTHORISATION_LIST',
        projectId: null,
        clientId: ca.clientId,
        status: ca.status,
        canView: Boolean(ca.canView),
        canReuse: Boolean(ca.canReuse),
        statementData: ca,
        expiresAt: ca.expiresAt || null,
      });
    }
  }

  for (const seed of SEED_USERS) {
    if (!seed.suspension) continue;
    const u = usersByEmail.get(seed.email.toLowerCase());
    const admin = usersByEmail.get(seed.suspension.createdByEmail.toLowerCase());
    suspensions.push({
      id: crypto.randomUUID(),
      userId: u.id,
      scopeType: seed.suspension.scopeType,
      projectId: null,
      clientId: null,
      reason: seed.suspension.reason,
      status: 'ACTIVE',
      createdBy: admin?.id || null,
      createdAt: new Date().toISOString(),
      expiresAt: null,
    });
  }

  const authRepository = {
    async findUserByEmailWithRoles(email) {
      return usersByEmail.get(email.toLowerCase()) || null;
    },
    async findUserByIdWithRoles(id) {
      const u = usersById.get(id);
      if (!u) return null;
      const { passwordHash: _omitted, ...pub } = u;
      return pub;
    },
    async createUserWithRole({ email, fullName, passwordHash: hash, roleCode }) {
      const id = crypto.randomUUID();
      const role = roleByCode.get(roleCode);
      const user = {
        id,
        email: email.toLowerCase(),
        fullName,
        passwordHash: hash,
        accountStatus: 'ACTIVE',
        roles: [role.code],
        roleNames: [role.name],
      };
      usersById.set(id, user);
      usersByEmail.set(user.email, user);
      statements.push({
        userId: id,
        source: 'HR',
        projectId: null,
        clientId: null,
        status: 'ACTIVE',
        canView: true,
        canReuse: true,
        statementData: { employmentType: 'EMPLOYEE' },
        expiresAt: null,
      });
      const { passwordHash: _omitted, ...pub } = user;
      return pub;
    },
  };

  const identityRepository = {
    async findUserById(id) {
      return authRepository.findUserByIdWithRoles(id);
    },
    async findAuthorityStatement({ userId, source, projectId = null, clientId = null }) {
      return (
        statements.find(
          (s) =>
            s.userId === userId &&
            s.source === source &&
            (s.projectId || null) === (projectId || null) &&
            (s.clientId || null) === (clientId || null),
        ) || null
      );
    },
    async findActiveSuspensions({ userId, projectId = null, clientId = null }) {
      return suspensions.filter((s) => {
        if (s.userId !== userId || s.status !== 'ACTIVE') return false;
        if (s.scopeType === 'USER') return true;
        if (s.scopeType === 'PROJECT_ASSIGNMENT' && projectId && s.projectId === projectId) return true;
        if (s.scopeType === 'CLIENT_AUTHORISATION' && clientId && s.clientId === clientId) return true;
        return false;
      });
    },
    async createSuspension(input) {
      const record = { id: crypto.randomUUID(), ...input, status: 'ACTIVE', createdAt: new Date().toISOString() };
      suspensions.push(record);
      return record;
    },
  };

  const auditRepository = {
    async createAuditLog(entry) {
      const record = { id: crypto.randomUUID(), ...entry, createdAt: new Date().toISOString() };
      auditLogs.unshift(record);
      return record;
    },
    async listAuditLogs({ limit = 50, offset = 0 } = {}) {
      return { total: auditLogs.length, limit, offset, items: auditLogs.slice(offset, offset + limit) };
    },
  };

  return { authRepository, identityRepository, auditRepository, auditLogs, usersByEmail };
}

describe('Module 1: Identity, Auth & Access Control (FR01, UC12, IN11/12/17)', () => {
  let app;
  let stores;

  before(async () => {
    stores = await createInMemoryStores();
    app = createApp({
      authRepository: stores.authRepository,
      identityRepository: stores.identityRepository,
      auditRepository: stores.auditRepository,
      resourceCatalog: SAMPLE_RESOURCES,
      checkDb: async () => {},
    });
  });

  it('maps all 10 roles to permissions in a single Role-Permission Map', () => {
    assert.equal(Object.keys(ROLE_PERMISSION_MAP).length, 10);
    assert.ok(ROLE_PERMISSION_MAP.FIELD_ENGINEER.includes('booking:create'));
    assert.ok(ROLE_PERMISSION_MAP.REVIEWER.includes('knowledge:review'));
    assert.ok(ROLE_PERMISSION_MAP.SPECIALIST.includes('inspection:sign'));
  });

  it('supports basic signup and login with permissions derived from data', async () => {
    const signup = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/signup',
      body: {
        fullName: 'New Engineer',
        email: 'new.engineer@example.com',
        password: 'StrongPassword123!',
        roleCode: 'FIELD_ENGINEER',
      },
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.ok(signup.data.user.permissions.includes('booking:create'));

    const me = await invokeApp(app, { path: '/api/auth/me', token: signup.data.token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'new.engineer@example.com');
  });

  it('enforces separate canView and canReuse flags on client material', async () => {
    const engineer = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'field.engineer@example.com', password: DEMO_PASSWORD },
    });
    const engCheck = await invokeApp(app, {
      path: '/api/identity/access-check?projectId=PRJ-001&clientId=CLT-001',
      token: engineer.data.token,
    });
    assert.equal(engCheck.data.decision, 'ALLOW');
    assert.equal(engCheck.data.canView, true);
    assert.equal(engCheck.data.canReuse, false);

    const manager = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'project.manager@example.com', password: DEMO_PASSWORD },
    });
    const mgrCheck = await invokeApp(app, {
      path: '/api/identity/access-check?projectId=PRJ-001&clientId=CLT-001',
      token: manager.data.token,
    });
    assert.equal(mgrCheck.data.decision, 'ALLOW');
    assert.equal(mgrCheck.data.canView, true);
    assert.equal(mgrCheck.data.canReuse, true);
  });

  it('enforces A21 Metadata Isolation on titles, suggestions, histories, and counts', async () => {
    const engineer = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'field.engineer@example.com', password: DEMO_PASSWORD },
    });
    const engRes = await invokeApp(app, {
      path: '/api/identity/resources',
      token: engineer.data.token,
    });
    assert.equal(engRes.status, 200);
    assert.equal(engRes.data.totalCount, 2);
    assert.ok(engRes.data.items.every((i) => i.projectId === 'PRJ-001'));
    assert.equal(engRes.data.suggestions.some((s) => s.includes('turbine')), false);
    assert.equal(engRes.data.specialistHistories.some((h) => h.history.includes('Priya')), false);

    const director = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'director@example.com', password: DEMO_PASSWORD },
    });
    const dirRes = await invokeApp(app, {
      path: '/api/identity/resources',
      token: director.data.token,
    });
    assert.equal(dirRes.data.totalCount, 4);
  });

  it('enforces A02 suspension blocking login and new access immediately', async () => {
    const blocked = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'suspended.engineer@example.com', password: DEMO_PASSWORD },
    });
    assert.equal(blocked.status, 403);

    const admin = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'security.admin@example.com', password: DEMO_PASSWORD },
    });
    const reviewer = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: 'reviewer@example.com', password: DEMO_PASSWORD },
    });

    const suspend = await invokeApp(app, {
      method: 'POST',
      path: '/api/identity/suspend',
      token: admin.data.token,
      body: {
        userId: reviewer.data.user.id,
        scopeType: 'PROJECT_ASSIGNMENT',
        projectId: 'PRJ-001',
        reason: 'Security hold for review',
      },
    });
    assert.equal(suspend.status, 201);

    const after = await invokeApp(app, {
      path: '/api/identity/access-check?projectId=PRJ-001&clientId=CLT-001',
      token: reviewer.data.token,
    });
    assert.equal(after.data.decision, 'DENY');
    assert.equal(after.data.blockedBySuspension, true);

    const logs = await invokeApp(app, { path: '/api/audit/logs', token: admin.data.token });
    assert.equal(logs.status, 200);
    assert.ok(logs.data.total >= 5);
  });
});
