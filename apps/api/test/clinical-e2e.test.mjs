import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ??=
  'test_only_jwt_secret_0123456789abcdef0123456789abcdef';
process.env.CORS_ORIGIN = 'http://localhost:3000';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const { Test } = require('@nestjs/testing');
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

const { AppModule } = require('../dist/app.module.js');
const { configureApp } = require('../dist/app.configure.js');
const { AuthService } = require('../dist/auth/auth.service.js');
const { ClinicalService } = require('../dist/clinical/clinical.service.js');

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');
const seedPath = path.join(apiDir, 'prisma', 'seed.mjs');
const prismaCli = require.resolve('prisma/build/index.js');

const PASSWORD = 'P4Password!23456';
const ALL_ROLES = [
  'CUSTOMER',
  'FISIOTERAPIS',
  'ADMIN',
  'FAT',
  'MANAGEMENT',
  'SUPERADMIN',
];

const rawDbUrl = process.env.DATABASE_URL;
let isLocal = false;
try {
  if (rawDbUrl) {
    const u = new URL(rawDbUrl);
    isLocal = ['localhost', '127.0.0.1', '::1'].includes(
      u.hostname.replace(/^\[|\]$/g, ''),
    );
  }
} catch {
  isLocal = false;
}

const prisma = isLocal ? new PrismaClient() : null;

const created = {
  users: new Set(),
  bookings: new Set(),
  services: new Set(),
  sessions: new Set(),
  encounters: new Set(),
};

let app = null;
let baseUrl = '';
let authService = null;
let clinicalService = null;

function decodeJwt(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

async function api(route, { method = 'GET', body, token, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (body !== undefined) finalHeaders['content-type'] = 'application/json';
  if (token) finalHeaders.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

async function makeUser({ role = 'CUSTOMER', status = 'ACTIVE' } = {}) {
  const email = `p4-${randomUUID()}@example.test`;
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: {
      email,
      fullName: `SYNTHETIC P4 ${role}`,
      passwordHash,
      role,
      status,
    },
  });
  created.users.add(user.id);
  return user;
}

async function loginDirect(user) {
  const res = await authService.login(
    { email: user.email, password: PASSWORD },
    { userAgent: 'ksbone-p4-e2e' },
  );
  const claims = decodeJwt(res.accessToken);
  created.sessions.add(claims.sid);
  return res;
}

async function makeService(overrides = {}) {
  const id = randomUUID();
  created.services.add(id);
  return prisma.service.create({
    data: {
      id,
      name: `SYNTHETIC P4 Service ${id.slice(0, 8)}`,
      description: 'Deskripsi layanan sintetis Phase 4 (bukan klaim klinis).',
      durationMinutes: 60,
      priceIdr: 150000,
      active: true,
      ...overrides,
    },
  });
}

async function createBooking(token, serviceId, scheduledAt, extra = {}) {
  const res = await api('/bookings', {
    method: 'POST',
    token,
    body: {
      serviceId,
      scheduledAt,
      address: 'Jl. Sintetis Phase 4 No. 1, Jakarta',
      notes: 'Catatan sintetis Phase 4',
      ...extra,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  created.bookings.add(res.body.id);
  return res.body;
}

async function confirmBooking(token, bookingId) {
  const res = await api(`/bookings/${bookingId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CONFIRMED' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function assignBooking(token, bookingId, body) {
  const res = await api(`/bookings/${bookingId}/assign`, {
    method: 'POST',
    token,
    body,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function setStatus(token, bookingId, status, reason) {
  const res = await api(`/bookings/${bookingId}/status`, {
    method: 'PATCH',
    token,
    body: { status, ...(reason ? { reason } : {}) },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function makeInProgressBooking({ customerToken, adminToken, serviceId, therapistId, at }) {
  const booking = await createBooking(customerToken, serviceId, at);
  await confirmBooking(adminToken, booking.id);
  await assignBooking(adminToken, booking.id, { therapistId, reason: 'Assign P4' });
  await setStatus((await getTokenForUserId(therapistId)), booking.id, 'IN_PROGRESS', 'Mulai P4');
  return booking;
}

// Cache tokens by user id for therapist status transitions (need real token)
const tokenCache = new Map();
async function getTokenForUserId(userId) {
  if (tokenCache.has(userId)) return tokenCache.get(userId);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  const login = await loginDirect(user);
  tokenCache.set(userId, login.accessToken);
  return login.accessToken;
}

function assertNoClinicalKeys(obj) {
  const forbidden = [
    'assessments',
    'progressNotes',
    'statusHistory',
    'chiefComplaint',
    'sessionSummary',
    'statusReason',
    'relevantHistory',
    'examinationFindings',
    'rehabilitationGoals',
    'planAndInterventions',
    'outcomeEvaluation',
    'followUp',
    'changeReason',
  ];
  for (const k of forbidden) {
    assert.equal(k in (obj ?? {}), false, `operational shape must not contain ${k}`);
  }
}

function assertNoSentinels(serialized, sentinels) {
  for (const s of sentinels) {
    assert.equal(serialized.includes(s), false, `audit metadata leaked sentinel: ${s}`);
  }
}

function flattenKeys(obj, out = []) {
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    out.push(k);
    if (v && typeof v === 'object') flattenKeys(v, out);
  }
  return out;
}

describe(
  'Phase 4 clinical encounter E2E',
  {
    skip:
      !isLocal &&
      'DATABASE_URL must point to local PostgreSQL (localhost/127.0.0.1/::1)',
  },
  () => {
    before(async () => {
      const env = { ...process.env };
      execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', schemaPath], {
        cwd: apiDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      execFileSync(process.execPath, [seedPath], {
        cwd: apiDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication();
      configureApp(app);
      await app.init();
      await app.listen(0, '127.0.0.1');
      baseUrl = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
      authService = app.get(AuthService);
      clinicalService = app.get(ClinicalService);
    });

    after(async () => {
      try {
        const userIds = [...created.users];
        if (prisma && userIds.length) {
          // find encounters tied to these users/bookings
          const dbBookings = await prisma.booking.findMany({
            where: { customerId: { in: userIds } },
            select: { id: true },
          });
          const bookingIds = [...new Set([...created.bookings, ...dbBookings.map((b) => b.id)])];
          const encounters = await prisma.clinicalEncounter.findMany({
            where: {
              OR: [
                { bookingId: { in: bookingIds } },
                { customerId: { in: userIds } },
                { therapistId: { in: userIds } },
              ],
            },
            select: { id: true },
          });
          const encounterIds = [...new Set([...created.encounters, ...encounters.map((e) => e.id)])];

          const dbSessions = await prisma.authSession.findMany({
            where: { userId: { in: userIds } },
            select: { id: true },
          });
          const sessionIds = [...new Set([...created.sessions, ...dbSessions.map((s) => s.id)])];
          const resourceIds = [
            ...new Set([...userIds, ...sessionIds, ...bookingIds, ...created.services, ...encounterIds]),
          ];

          await prisma.auditEvent.deleteMany({
            where: {
              OR: [
                { actorId: { in: userIds } },
                { resourceId: { in: resourceIds } },
              ],
            },
          });

          if (encounterIds.length) {
            // cascade deletes revisions/statusHistory via schema
            await prisma.clinicalEncounter.deleteMany({ where: { id: { in: encounterIds } } });
          }
          if (bookingIds.length) {
            // clean any remaining encounters by booking (safety)
            await prisma.clinicalEncounter.deleteMany({ where: { bookingId: { in: bookingIds } } });
            await prisma.bookingStatusHistory.deleteMany({ where: { bookingId: { in: bookingIds } } });
            await prisma.assignment.deleteMany({ where: { bookingId: { in: bookingIds } } });
            await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
          }
          await prisma.authSession.deleteMany({
            where: { OR: [{ userId: { in: userIds } }, { id: { in: sessionIds } }] },
          });
          await prisma.user.deleteMany({ where: { id: { in: userIds } } });
        }
        if (prisma && created.services.size) {
          await prisma.service.deleteMany({ where: { id: { in: [...created.services] } } });
        }
      } catch (error) {
        console.error('Phase 4 E2E cleanup error:', error?.message ?? error);
      } finally {
        if (app) await app.close();
        if (prisma) await prisma.$disconnect();
      }
    });
    it('1. create encounter from IN_PROGRESS/COMPLETED booking, duplicate + concurrent conflict', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt] = await Promise.all([loginDirect(admin), loginDirect(customer), loginDirect(therapist)]);
      const service = await makeService();

      // IN_PROGRESS booking
      const b1 = await createBooking(tc.accessToken, service.id, '2034-01-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, b1.id);
      await assignBooking(ta.accessToken, b1.id, { therapistId: therapist.id, reason: 'assign p4-1' });
      await setStatus(tt.accessToken, b1.id, 'IN_PROGRESS', 'mulai');

      const createRes = await api('/encounters', {
        method: 'POST',
        token: tt.accessToken,
        body: { bookingId: b1.id },
      });
      assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
      const enc = createRes.body;
      created.encounters.add(enc.id);
      assert.equal(enc.bookingId, b1.id);
      assert.equal(enc.customerId, customer.id);
      assert.equal(enc.therapistId, therapist.id);
      assert.equal(enc.status, 'IN_PROGRESS');
      assert.ok(enc.id);
      assert.equal(enc.completedAt, null);
      assert.equal(enc.cancelledAt, null);
      // operational shape
      assertNoClinicalKeys(enc);
      assert.deepEqual(Object.keys(enc.booking).sort(), ['id', 'scheduledAt', 'serviceNameSnapshot', 'status'].sort());

      // DB status history
      const history = await prisma.encounterStatusHistory.findMany({
        where: { encounterId: enc.id },
        orderBy: { createdAt: 'asc' },
      });
      assert.equal(history.length, 1);
      assert.equal(history[0].fromStatus, null);
      assert.equal(history[0].toStatus, 'IN_PROGRESS');
      assert.equal(history[0].changedById, therapist.id);
      assert.equal(history[0].reason, 'ENCOUNTER_CREATED');

      // audit
      const createAudit = await prisma.auditEvent.findMany({
        where: { action: 'CLINICAL_ENCOUNTER_CREATED', resourceId: enc.id, actorId: therapist.id },
      });
      assert.equal(createAudit.length, 1);
      assert.equal(createAudit[0].metadata.bookingId, b1.id);
      assert.equal(createAudit[0].metadata.status, 'IN_PROGRESS');

      // COMPLETED booking eligible
      const b2 = await createBooking(tc.accessToken, service.id, '2034-01-01T10:00:00.000Z');
      await confirmBooking(ta.accessToken, b2.id);
      await assignBooking(ta.accessToken, b2.id, { therapistId: therapist.id, reason: 'assign p4-2' });
      await setStatus(tt.accessToken, b2.id, 'IN_PROGRESS');
      await setStatus(tt.accessToken, b2.id, 'COMPLETED');
      const createCompleted = await api('/encounters', {
        method: 'POST',
        token: tt.accessToken,
        body: { bookingId: b2.id },
      });
      assert.equal(createCompleted.status, 201, JSON.stringify(createCompleted.body));
      created.encounters.add(createCompleted.body.id);

      // duplicate sequential
      const dup = await api('/encounters', {
        method: 'POST',
        token: tt.accessToken,
        body: { bookingId: b1.id },
      });
      assert.equal(dup.status, 409, JSON.stringify(dup.body));

      // concurrent duplicate
      const b3 = await createBooking(tc.accessToken, service.id, '2034-01-01T12:00:00.000Z');
      await confirmBooking(ta.accessToken, b3.id);
      await assignBooking(ta.accessToken, b3.id, { therapistId: therapist.id, reason: 'assign p4-3' });
      await setStatus(tt.accessToken, b3.id, 'IN_PROGRESS');
      const [r1, r2] = await Promise.all([
        api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: b3.id } }),
        api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: b3.id } }),
      ]);
      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409], `concurrent: ${JSON.stringify(r1.body)} / ${JSON.stringify(r2.body)}`);
      const winner = r1.status === 201 ? r1.body : r2.body;
      created.encounters.add(winner.id);
      const rows = await prisma.clinicalEncounter.findMany({ where: { bookingId: b3.id } });
      assert.equal(rows.length, 1);
    });
    it('2. eligibility and assignment failures', async () => {
      const [admin, customer, therapist, otherTherapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt, ttOther] = await Promise.all([
        loginDirect(admin), loginDirect(customer), loginDirect(therapist), loginDirect(otherTherapist),
      ]);
      const service = await makeService();

      // REQUESTED (no therapist) -> policy denies NOT_ASSIGNED_THERAPIST (403) for therapist
      const bRequested = await createBooking(tc.accessToken, service.id, '2034-02-01T08:00:00.000Z');
      const reqRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: bRequested.id } });
      assert.equal(reqRes.status, 403, JSON.stringify(reqRes.body));

      // CONFIRMED (no therapist) -> 403 NOT_ASSIGNED_THERAPIST
      const bConfirmed = await createBooking(tc.accessToken, service.id, '2034-02-01T10:00:00.000Z');
      await confirmBooking(ta.accessToken, bConfirmed.id);
      const confRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: bConfirmed.id } });
      assert.equal(confRes.status, 403, JSON.stringify(confRes.body));

      // ASSIGNED (has therapist) but ineligible status -> 409 for assigned therapist
      const bAssigned = await createBooking(tc.accessToken, service.id, '2034-02-01T12:00:00.000Z');
      await confirmBooking(ta.accessToken, bAssigned.id);
      await assignBooking(ta.accessToken, bAssigned.id, { therapistId: therapist.id, reason: 'assign' });
      const assignedRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: bAssigned.id } });
      assert.equal(assignedRes.status, 409, JSON.stringify(assignedRes.body));

      // unassigned other FISIOTERAPIS on IN_PROGRESS booking -> 403 + ACCESS_DENIED audited
      const bIp = await createBooking(tc.accessToken, service.id, '2034-02-01T14:00:00.000Z');
      await confirmBooking(ta.accessToken, bIp.id);
      await assignBooking(ta.accessToken, bIp.id, { therapistId: therapist.id, reason: 'assign' });
      await setStatus(tt.accessToken, bIp.id, 'IN_PROGRESS');
      const beforeDenied = await prisma.auditEvent.count({
        where: { action: 'ACCESS_DENIED', actorId: otherTherapist.id, resourceType: 'ClinicalEncounter' },
      });
      const otherRes = await api('/encounters', { method: 'POST', token: ttOther.accessToken, body: { bookingId: bIp.id } });
      assert.equal(otherRes.status, 403, JSON.stringify(otherRes.body));
      const afterDenied = await prisma.auditEvent.count({
        where: { action: 'ACCESS_DENIED', actorId: otherTherapist.id, resourceType: 'ClinicalEncounter' },
      });
      assert.ok(afterDenied > beforeDenied);
      const denyAudit = await prisma.auditEvent.findFirst({
        where: { action: 'ACCESS_DENIED', actorId: otherTherapist.id, resourceType: 'ClinicalEncounter' },
        orderBy: { createdAt: 'desc' },
      });
      assert.equal(denyAudit.metadata.reason, 'NOT_ASSIGNED_THERAPIST');

      // unknown booking -> 404
      const missing = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: randomUUID() } });
      assert.equal(missing.status, 404, JSON.stringify(missing.body));

      // bad uuid
      const badUuid = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: 'not-a-uuid' } });
      assert.equal(badUuid.status, 400, JSON.stringify(badUuid.body));

      // ADMIN/SUPERADMIN/CUSTOMER create -> 403
      const [tAdmin, tCustomer] = [ta, tc];
      const superadmin = await makeUser({ role: 'SUPERADMIN' });
      const tsa = await loginDirect(superadmin);
      for (const [label, tok] of [['ADMIN', tAdmin.accessToken], ['SUPERADMIN', tsa.accessToken], ['CUSTOMER', tCustomer.accessToken]]) {
        const r = await api('/encounters', { method: 'POST', token: tok, body: { bookingId: bIp.id } });
        assert.equal(r.status, 403, `${label} create must be 403: ${JSON.stringify(r.body)}`);
      }
    });
    it('3. six-role isolation and operational/admin redaction', async () => {
      const [admin, superadmin, customer, otherCustomer, therapist, otherTherapist, fat, management] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'SUPERADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
        makeUser({ role: 'FISIOTERAPIS' }),
        makeUser({ role: 'FAT' }),
        makeUser({ role: 'MANAGEMENT' }),
      ]);
      const [ta, tsa, tc, tcOther, tt, ttOther, tfat, tmg] = await Promise.all([
        loginDirect(admin), loginDirect(superadmin), loginDirect(customer), loginDirect(otherCustomer),
        loginDirect(therapist), loginDirect(otherTherapist), loginDirect(fat), loginDirect(management),
      ]);
      const service = await makeService();

      // build IN_PROGRESS booking and encounter with sentinel clinical content
      const booking = await createBooking(tc.accessToken, service.id, '2034-03-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, booking.id);
      await assignBooking(ta.accessToken, booking.id, { therapistId: therapist.id, reason: 'assign iso' });
      await setStatus(tt.accessToken, booking.id, 'IN_PROGRESS', 'mulai');

      const encRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: booking.id } });
      assert.equal(encRes.status, 201, JSON.stringify(encRes.body));
      const enc = encRes.body;
      created.encounters.add(enc.id);

      const ASSESS_SENTINEL = 'SENTINEL_ASSESSMENT_P4_ISO_7f3a';
      const PROGRESS_SENTINEL = 'SENTINEL_PROGRESS_P4_ISO_9b2c';
      const FOLLOW_SENTINEL = 'SENTINEL_FOLLOWUP_P4_ISO_4d1e';

      const asRes = await api(`/encounters/${enc.id}/assessments`, {
        method: 'POST',
        token: tt.accessToken,
        body: { chiefComplaint: ASSESS_SENTINEL, relevantHistory: 'hx', examinationFindings: 'exam', rehabilitationGoals: 'goal', planAndInterventions: 'plan', outcomeEvaluation: 'outcome' },
      });
      assert.equal(asRes.status, 201, JSON.stringify(asRes.body));
      const prRes = await api(`/encounters/${enc.id}/progress`, {
        method: 'POST',
        token: tt.accessToken,
        body: { sessionSummary: PROGRESS_SENTINEL, followUp: FOLLOW_SENTINEL },
      });
      assert.equal(prRes.status, 201, JSON.stringify(prRes.body));

      // CUSTOMER: list 403, detail 403 (ACCESS_DENIED audited), writes 403, me/progress 200
      assert.equal((await api('/encounters', { token: tc.accessToken })).status, 403);
      const customerDetail = await api(`/encounters/${enc.id}`, { token: tc.accessToken });
      assert.equal(customerDetail.status, 403);
      const customerDenied = await prisma.auditEvent.findFirst({
        where: {
          action: 'ACCESS_DENIED',
          actorId: customer.id,
          OR: [
            { resourceType: 'ClinicalEncounter', resourceId: enc.id },
            { resourceType: 'Route', metadata: { path: ['reason'], equals: 'ROLE_MISMATCH' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });
      assert.ok(customerDenied, 'customer denied read must be audited');
      assert.equal((await api('/encounters', { method: 'POST', token: tc.accessToken, body: { bookingId: booking.id } })).status, 403);
      assert.equal((await api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: tc.accessToken, body: { chiefComplaint: 'x' } })).status, 403);
      assert.equal((await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tc.accessToken, body: { sessionSummary: 'x' } })).status, 403);
      assert.equal((await api(`/encounters/${enc.id}/status`, { method: 'PATCH', token: tc.accessToken, body: { status: 'COMPLETED' } })).status, 403);
      assert.equal((await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tc.accessToken })).status, 403);
      const myProg = await api('/encounters/me/progress', { token: tc.accessToken });
      assert.equal(myProg.status, 200);
      assert.ok(Array.isArray(myProg.body));

      // Other FISIOTERAPIS: list excludes, detail 403 NOT_RESPONSIBLE_THERAPIST, writes 403
      const otherList = await api('/encounters', { token: ttOther.accessToken });
      assert.equal(otherList.status, 200);
      assert.ok(!otherList.body.some((e) => e.id === enc.id), 'other therapist must not see encounter');
      const otherDetail = await api(`/encounters/${enc.id}`, { token: ttOther.accessToken });
      assert.equal(otherDetail.status, 403);
      const otherDenied = await prisma.auditEvent.findFirst({
        where: { action: 'ACCESS_DENIED', actorId: otherTherapist.id, resourceId: enc.id },
        orderBy: { createdAt: 'desc' },
      });
      assert.equal(otherDenied.metadata.reason, 'NOT_RESPONSIBLE_THERAPIST');
      for (const [name, res] of [
        ['assessment', await api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: ttOther.accessToken, body: { chiefComplaint: 'x' } })],
        ['progress', await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: ttOther.accessToken, body: { sessionSummary: 'x' } })],
        ['status', await api(`/encounters/${enc.id}/status`, { method: 'PATCH', token: ttOther.accessToken, body: { status: 'COMPLETED' } })],
        ['release', await api(`/encounters/${enc.id}/release`, { method: 'POST', token: ttOther.accessToken })],
      ]) {
        assert.equal(res.status, 403, `${name} by other therapist must be 403`);
      }

      // ADMIN & SUPERADMIN: list/detail 200 operational-only, no clinical content/keys, writes 403
      for (const [label, tok, actor] of [['ADMIN', ta.accessToken, admin], ['SUPERADMIN', tsa.accessToken, superadmin]]) {
        const list = await api('/encounters', { token: tok });
        assert.equal(list.status, 200);
        const listed = list.body.find((e) => e.id === enc.id);
        assert.ok(listed, `${label} list should include encounter`);
        assertNoClinicalKeys(listed);
        const detail = await api(`/encounters/${enc.id}`, { token: tok });
        assert.equal(detail.status, 200, JSON.stringify(detail.body));
        assertNoClinicalKeys(detail.body);
        const serialized = JSON.stringify(detail.body);
        assert.equal(serialized.includes(ASSESS_SENTINEL), false);
        assert.equal(serialized.includes(PROGRESS_SENTINEL), false);
        assert.equal(serialized.includes(FOLLOW_SENTINEL), false);
        // writes denied (role mismatch)
        for (const [name, res] of [
          ['create', await api('/encounters', { method: 'POST', token: tok, body: { bookingId: booking.id } })],
          ['assessment', await api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: tok, body: { chiefComplaint: 'x' } })],
          ['progress', await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tok, body: { sessionSummary: 'x' } })],
          ['status', await api(`/encounters/${enc.id}/status`, { method: 'PATCH', token: tok, body: { status: 'COMPLETED' } })],
          ['release', await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tok })],
        ]) {
          assert.equal(res.status, 403, `${label} ${name} must be 403`);
        }
        // write-deny audit (role mismatch audited by RolesGuard -> ACCESS_DENIED)
        const writeDenied = await prisma.auditEvent.findFirst({
          where: { action: 'ACCESS_DENIED', actorId: actor.id, resourceType: 'Route' },
          orderBy: { createdAt: 'desc' },
        });
        assert.ok(writeDenied, `${label} write denial should be audited`);
      }

      // FAT & MANAGEMENT: every endpoint 403
      for (const [label, tok] of [['FAT', tfat.accessToken], ['MANAGEMENT', tmg.accessToken]]) {
        const checks = [
          ['list', await api('/encounters', { token: tok })],
          ['detail', await api(`/encounters/${enc.id}`, { token: tok })],
          ['create', await api('/encounters', { method: 'POST', token: tok, body: { bookingId: booking.id } })],
          ['assessment', await api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: tok, body: { chiefComplaint: 'x' } })],
          ['progress', await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tok, body: { sessionSummary: 'x' } })],
          ['status', await api(`/encounters/${enc.id}/status`, { method: 'PATCH', token: tok, body: { status: 'COMPLETED' } })],
          ['release', await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tok })],
          ['meProgress', await api('/encounters/me/progress', { token: tok })],
        ];
        for (const [name, res] of checks) {
          assert.equal(res.status, 403, `${label} ${name} must be 403`);
        }
      }
    });
    it('4. lifecycle transitions, close audits, and post-cancel/completed write rules', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt] = await Promise.all([loginDirect(admin), loginDirect(customer), loginDirect(therapist)]);
      const service = await makeService();

      // Encounter A: will be COMPLETED then addendum allowed
      const bA = await createBooking(tc.accessToken, service.id, '2034-04-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, bA.id);
      await assignBooking(ta.accessToken, bA.id, { therapistId: therapist.id, reason: 'a' });
      await setStatus(tt.accessToken, bA.id, 'IN_PROGRESS');
      const encARes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: bA.id } });
      assert.equal(encARes.status, 201);
      const encA = encARes.body;
      created.encounters.add(encA.id);

      // add assessment+progress before close
      const a1 = await api(`/encounters/${encA.id}/assessments`, { method: 'POST', token: tt.accessToken, body: { chiefComplaint: 'keluhan awal' } });
      assert.equal(a1.status, 201, JSON.stringify(a1.body));
      const p1 = await api(`/encounters/${encA.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'ringkasan awal' } });
      assert.equal(p1.status, 201, JSON.stringify(p1.body));

      // complete
      const completeRes = await api(`/encounters/${encA.id}/status`, {
        method: 'PATCH', token: tt.accessToken, body: { status: 'COMPLETED', reason: 'selesai' },
      });
      assert.equal(completeRes.status, 200, JSON.stringify(completeRes.body));
      assert.equal(completeRes.body.status, 'COMPLETED');
      assert.ok(completeRes.body.completedAt);
      assert.equal(completeRes.body.cancelledAt, null);

      const encADb = await prisma.clinicalEncounter.findUnique({ where: { id: encA.id } });
      assert.ok(encADb.completedAt);
      assert.equal(encADb.cancelledAt, null);
      const closeAudits = await prisma.auditEvent.findMany({
        where: { action: 'CLINICAL_ENCOUNTER_CLOSED', resourceId: encA.id },
        orderBy: { createdAt: 'asc' },
      });
      assert.equal(closeAudits.length, 1);
      assert.equal(closeAudits[0].metadata.fromStatus, 'IN_PROGRESS');
      assert.equal(closeAudits[0].metadata.toStatus, 'COMPLETED');
      assert.equal(closeAudits[0].metadata.hasReason, true);

      // closing again -> 403 INVALID_ENCOUNTER_STATUS
      const closeAgain = await api(`/encounters/${encA.id}/status`, { method: 'PATCH', token: tt.accessToken, body: { status: 'CANCELLED' } });
      assert.equal(closeAgain.status, 403, JSON.stringify(closeAgain.body));
      const denyClose = await prisma.auditEvent.findFirst({
        where: { action: 'ACCESS_DENIED', actorId: therapist.id, resourceId: encA.id },
        orderBy: { createdAt: 'desc' },
      });
      assert.equal(denyClose.metadata.reason, 'INVALID_ENCOUNTER_STATUS');

      // invalid body status -> 400
      const badStatus = await api(`/encounters/${encA.id}/status`, { method: 'PATCH', token: tt.accessToken, body: { status: 'IN_PROGRESS' } });
      assert.equal(badStatus.status, 400, JSON.stringify(badStatus.body));
      const badStatus2 = await api(`/encounters/${encA.id}/status`, { method: 'PATCH', token: tt.accessToken, body: { status: 'BOGUS' } });
      assert.equal(badStatus2.status, 400, JSON.stringify(badStatus2.body));

      // addendum after COMPLETED allowed
      const addendum = await api(`/encounters/${encA.id}/assessments`, {
        method: 'POST', token: tt.accessToken,
        body: { chiefComplaint: 'addendum after complete', changeReason: 'koreksi' },
      });
      assert.equal(addendum.status, 201, JSON.stringify(addendum.body));
      const progAfterComplete = await api(`/encounters/${encA.id}/progress`, {
        method: 'POST', token: tt.accessToken, body: { sessionSummary: 'progress after complete' },
      });
      assert.equal(progAfterComplete.status, 201, JSON.stringify(progAfterComplete.body));

      // Encounter B: CANCELLED blocks writes
      const bB = await createBooking(tc.accessToken, service.id, '2034-04-01T10:00:00.000Z');
      await confirmBooking(ta.accessToken, bB.id);
      await assignBooking(ta.accessToken, bB.id, { therapistId: therapist.id, reason: 'b' });
      await setStatus(tt.accessToken, bB.id, 'IN_PROGRESS');
      const encBRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: bB.id } });
      assert.equal(encBRes.status, 201);
      const encB = encBRes.body;
      created.encounters.add(encB.id);

      const cancelRes = await api(`/encounters/${encB.id}/status`, {
        method: 'PATCH', token: tt.accessToken, body: { status: 'CANCELLED', reason: 'batal' },
      });
      assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body));
      assert.equal(cancelRes.body.status, 'CANCELLED');
      assert.ok(cancelRes.body.cancelledAt);
      assert.equal(cancelRes.body.completedAt, null);

      const encBDb = await prisma.clinicalEncounter.findUnique({ where: { id: encB.id } });
      assert.ok(encBDb.cancelledAt);
      assert.equal(encBDb.completedAt, null);
      const historyB = await prisma.encounterStatusHistory.findMany({ where: { encounterId: encB.id }, orderBy: { createdAt: 'asc' } });
      assert.deepEqual(historyB.map((h) => [h.fromStatus, h.toStatus]), [[null, 'IN_PROGRESS'], ['IN_PROGRESS', 'CANCELLED']]);

      // writes after CANCELLED blocked
      const assessCancelled = await api(`/encounters/${encB.id}/assessments`, { method: 'POST', token: tt.accessToken, body: { chiefComplaint: 'x' } });
      assert.equal(assessCancelled.status, 403, JSON.stringify(assessCancelled.body));
      const assessDenied = await prisma.auditEvent.findFirst({
        where: { action: 'ACCESS_DENIED', actorId: therapist.id, resourceId: encB.id },
        orderBy: { createdAt: 'desc' },
      });
      assert.equal(assessDenied.metadata.reason, 'ENCOUNTER_CANCELLED');

      const progCancelled = await api(`/encounters/${encB.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'x' } });
      assert.equal(progCancelled.status, 403);
      const releaseCancelled = await api(`/encounters/${encB.id}/release`, { method: 'POST', token: tt.accessToken });
      assert.equal(releaseCancelled.status, 409, JSON.stringify(releaseCancelled.body)); // not COMPLETED
    });
    it('5. assessment/progress revision history and validation', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt] = await Promise.all([loginDirect(admin), loginDirect(customer), loginDirect(therapist)]);
      const service = await makeService();

      const booking = await createBooking(tc.accessToken, service.id, '2034-05-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, booking.id);
      await assignBooking(ta.accessToken, booking.id, { therapistId: therapist.id, reason: 'rev' });
      await setStatus(tt.accessToken, booking.id, 'IN_PROGRESS');
      const encRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: booking.id } });
      assert.equal(encRes.status, 201);
      const enc = encRes.body;
      created.encounters.add(enc.id);

      // assessment v1
      const a1 = await api(`/encounters/${enc.id}/assessments`, {
        method: 'POST', token: tt.accessToken,
        body: { chiefComplaint: 'keluhan v1', relevantHistory: 'riwayat v1', examinationFindings: 'temuan v1' },
      });
      assert.equal(a1.status, 201, JSON.stringify(a1.body));
      assert.equal(a1.body.version, 1);
      assert.equal(a1.body.chiefComplaint, 'keluhan v1');

      // assessment v2 with reason and different content
      const a2 = await api(`/encounters/${enc.id}/assessments`, {
        method: 'POST', token: tt.accessToken,
        body: { chiefComplaint: 'keluhan v2', relevantHistory: 'riwayat v2', changeReason: 'koreksi data' },
      });
      assert.equal(a2.status, 201, JSON.stringify(a2.body));
      assert.equal(a2.body.version, 2);
      assert.equal(a2.body.changeReason, 'koreksi data');

      // GET returns both asc with original v1 unchanged
      const detail = await api(`/encounters/${enc.id}`, { token: tt.accessToken });
      assert.equal(detail.status, 200);
      assert.equal(detail.body.assessments.length, 2);
      assert.deepEqual(detail.body.assessments.map((r) => r.version), [1, 2]);
      assert.equal(detail.body.assessments[0].chiefComplaint, 'keluhan v1');
      assert.equal(detail.body.assessments[0].relevantHistory, 'riwayat v1');
      assert.equal(detail.body.assessments[0].examinationFindings, 'temuan v1');
      assert.equal(detail.body.assessments[1].chiefComplaint, 'keluhan v2');
      assert.equal(detail.body.assessments[1].changeReason, 'koreksi data');

      // audit CREATED then REVISED
      const assessAudits = await prisma.auditEvent.findMany({
        where: { actorId: therapist.id, resourceType: 'ClinicalAssessmentRevision', resourceId: { in: [a1.body.id, a2.body.id] } },
        orderBy: { createdAt: 'asc' },
      });
      assert.deepEqual(assessAudits.map((a) => a.action), ['CLINICAL_ASSESSMENT_CREATED', 'CLINICAL_ASSESSMENT_REVISED']);
      assert.equal(assessAudits[0].metadata.version, 1);
      assert.equal(assessAudits[1].metadata.version, 2);
      assert.equal(assessAudits[1].metadata.hasReason, true);

      // empty/whitespace assessment -> 400
      const empty = await api(`/encounters/${enc.id}/assessments`, {
        method: 'POST', token: tt.accessToken,
        body: { chiefComplaint: '   ', relevantHistory: '', examinationFindings: null },
      });
      assert.equal(empty.status, 400, JSON.stringify(empty.body));
      const empty2 = await api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: tt.accessToken, body: {} });
      assert.equal(empty2.status, 400, JSON.stringify(empty2.body));

      // missing/blank sessionSummary -> 400
      const noSummary = await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { followUp: 'x' } });
      assert.equal(noSummary.status, 400, JSON.stringify(noSummary.body));
      const blankSummary = await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: '   ' } });
      assert.equal(blankSummary.status, 400, JSON.stringify(blankSummary.body));

      // DB verifies no revision rows deleted/overwritten
      const assessRows = await prisma.clinicalAssessmentRevision.findMany({ where: { encounterId: enc.id }, orderBy: { version: 'asc' } });
      assert.equal(assessRows.length, 2);
      assert.equal(assessRows[0].chiefComplaint, 'keluhan v1');
      assert.equal(assessRows[1].chiefComplaint, 'keluhan v2');

      // progress revisions also keep history
      const p1 = await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'prog v1' } });
      assert.equal(p1.status, 201);
      const p2 = await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'prog v2', followUp: 'lanjut', changeReason: 'update' } });
      assert.equal(p2.status, 201);
      const progRows = await prisma.clinicalProgressRevision.findMany({ where: { encounterId: enc.id }, orderBy: { version: 'asc' } });
      assert.equal(progRows.length, 2);
      assert.equal(progRows[0].sessionSummary, 'prog v1');
      assert.equal(progRows[1].sessionSummary, 'prog v2');
      assert.equal(progRows[1].followUp, 'lanjut');
    });
    it('6. customer progress release boundaries and snapshot immutability', async () => {
      const [admin, customer, otherCustomer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tcOther, tt] = await Promise.all([
        loginDirect(admin), loginDirect(customer), loginDirect(otherCustomer), loginDirect(therapist),
      ]);
      const service = await makeService();

      const booking = await createBooking(tc.accessToken, service.id, '2034-06-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, booking.id);
      await assignBooking(ta.accessToken, booking.id, { therapistId: therapist.id, reason: 'rel' });
      await setStatus(tt.accessToken, booking.id, 'IN_PROGRESS');
      const encRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: booking.id } });
      assert.equal(encRes.status, 201);
      const enc = encRes.body;
      created.encounters.add(enc.id);

      // before release /me/progress empty
      const beforeRelease = await api('/encounters/me/progress', { token: tc.accessToken });
      assert.equal(beforeRelease.status, 200);
      assert.deepEqual(beforeRelease.body, []);

      // release on IN_PROGRESS -> 409
      const relInProgress = await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tt.accessToken });
      assert.equal(relInProgress.status, 409, JSON.stringify(relInProgress.body));

      // complete but no progress -> 409
      await api(`/encounters/${enc.id}/status`, { method: 'PATCH', token: tt.accessToken, body: { status: 'COMPLETED' } });
      const relNoProgress = await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tt.accessToken });
      assert.equal(relNoProgress.status, 409, JSON.stringify(relNoProgress.body));

      // add progress v1, release
      const p1 = await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'V1 SUMMARY', followUp: 'V1 FOLLOW' } });
      assert.equal(p1.status, 201, JSON.stringify(p1.body));
      const rel1 = await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tt.accessToken });
      assert.equal(rel1.status, 200, JSON.stringify(rel1.body));
      assert.equal(rel1.body.releasedProgressVersion, 1);
      assert.ok(rel1.body.releasedToCustomerAt);

      const my1 = await api('/encounters/me/progress', { token: tc.accessToken });
      assert.equal(my1.status, 200);
      assert.equal(my1.body.length, 1);
      const item = my1.body[0];
      assert.equal(item.id, enc.id);
      assert.equal(item.bookingId, booking.id);
      assert.equal(item.status, 'COMPLETED');
      assert.ok(item.completedAt);
      assert.ok(item.releasedToCustomerAt);
      assert.deepEqual(Object.keys(item.booking).sort(), ['id', 'scheduledAt', 'serviceNameSnapshot'].sort());
      assert.equal(item.progress.version, 1);
      assert.equal(item.progress.sessionSummary, 'V1 SUMMARY');
      assert.equal(item.progress.followUp, 'V1 FOLLOW');
      // no assessments, no createdById, no internal fields
      assert.equal('assessments' in item, false);
      assert.equal('createdById' in item.progress, false);
      assert.equal('changeReason' in item.progress, false);
      assert.equal('statusHistory' in item, false);

      // add progress v2 WITHOUT re-release -> customer still sees v1
      const p2 = await api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'V2 SUMMARY', followUp: 'V2 FOLLOW' } });
      assert.equal(p2.status, 201);
      const myStillV1 = await api('/encounters/me/progress', { token: tc.accessToken });
      assert.equal(myStillV1.body[0].progress.version, 1);
      assert.equal(myStillV1.body[0].progress.sessionSummary, 'V1 SUMMARY');

      // re-release -> customer sees v2
      const rel2 = await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tt.accessToken });
      assert.equal(rel2.status, 200);
      assert.equal(rel2.body.releasedProgressVersion, 2);
      const my2 = await api('/encounters/me/progress', { token: tc.accessToken });
      assert.equal(my2.body[0].progress.version, 2);
      assert.equal(my2.body[0].progress.sessionSummary, 'V2 SUMMARY');
      assert.equal(my2.body[0].progress.followUp, 'V2 FOLLOW');

      // non-owning customer sees nothing
      const other = await api('/encounters/me/progress', { token: tcOther.accessToken });
      assert.equal(other.status, 200);
      assert.deepEqual(other.body, []);

      // audits
      const releaseAudits = await prisma.auditEvent.findMany({
        where: { action: 'CLINICAL_PROGRESS_RELEASED', resourceId: enc.id, actorId: therapist.id },
        orderBy: { createdAt: 'asc' },
      });
      assert.ok(releaseAudits.length >= 2);
      assert.deepEqual(releaseAudits.map((a) => a.metadata.releasedVersion), [1, 2]);
      const readAudit = await prisma.auditEvent.findFirst({
        where: { action: 'CLINICAL_PROGRESS_READ', actorId: customer.id },
        orderBy: { createdAt: 'desc' },
      });
      assert.ok(readAudit);
      assert.equal(readAudit.metadata.scope, 'CUSTOMER_RELEASED');
      assert.equal(typeof readAudit.metadata.count, 'number');
    });
    it('7. audit presence and clinical-content redaction', async () => {
      const [admin, customer, therapist, otherTherapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt, ttOther] = await Promise.all([
        loginDirect(admin), loginDirect(customer), loginDirect(therapist), loginDirect(otherTherapist),
      ]);
      const service = await makeService();
      const booking = await createBooking(tc.accessToken, service.id, '2034-07-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, booking.id);
      await assignBooking(ta.accessToken, booking.id, { therapistId: therapist.id, reason: 'audit-redact' });
      await setStatus(tt.accessToken, booking.id, 'IN_PROGRESS');

      const sentinels = [
        'SENTINEL_CC_7aa1', 'SENTINEL_HX_7aa2', 'SENTINEL_EX_7aa3',
        'SENTINEL_GOAL_7aa4', 'SENTINEL_PLAN_7aa5', 'SENTINEL_OUT_7aa6',
        'SENTINEL_REASON_7aa7', 'SENTINEL_SUMM_7aa8', 'SENTINEL_FU_7aa9',
        'SENTINEL_STATUS_REASON_7aa10',
      ];

      const encRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: booking.id } });
      assert.equal(encRes.status, 201, JSON.stringify(encRes.body));
      const enc = encRes.body;
      created.encounters.add(enc.id);

      // denied action (other therapist read)
      const denied = await api(`/encounters/${enc.id}`, { token: ttOther.accessToken });
      assert.equal(denied.status, 403);

      // read/list/update/close/release
      await api('/encounters', { token: tt.accessToken }); // list
      await api(`/encounters/${enc.id}`, { token: tt.accessToken }); // read
      await api(`/encounters/${enc.id}/assessments`, {
        method: 'POST', token: tt.accessToken,
        body: {
          chiefComplaint: sentinels[0], relevantHistory: sentinels[1], examinationFindings: sentinels[2],
          rehabilitationGoals: sentinels[3], planAndInterventions: sentinels[4], outcomeEvaluation: sentinels[5],
          changeReason: sentinels[6],
        },
      });
      await api(`/encounters/${enc.id}/progress`, {
        method: 'POST', token: tt.accessToken,
        body: { sessionSummary: sentinels[7], followUp: sentinels[8], changeReason: sentinels[6] },
      });
      await api(`/encounters/${enc.id}/status`, { method: 'PATCH', token: tt.accessToken, body: { status: 'COMPLETED', reason: sentinels[9] } });
      await api(`/encounters/${enc.id}/release`, { method: 'POST', token: tt.accessToken });
      await api('/encounters/me/progress', { token: tc.accessToken });

      // expected audit actions exist
      const actions = [
        'CLINICAL_ENCOUNTER_CREATED',
        'CLINICAL_ENCOUNTER_LISTED',
        'CLINICAL_ENCOUNTER_READ',
        'CLINICAL_ASSESSMENT_CREATED',
        'CLINICAL_PROGRESS_CREATED',
        'CLINICAL_ENCOUNTER_CLOSED',
        'CLINICAL_PROGRESS_RELEASED',
        'CLINICAL_PROGRESS_READ',
        'ACCESS_DENIED',
      ];
      for (const action of actions) {
        const count = await prisma.auditEvent.count({
          where: { action, OR: [{ actorId: { in: [therapist.id, customer.id, otherTherapist.id] } }, { resourceId: enc.id }] },
        });
        assert.ok(count >= 1, `expected audit action ${action}`);
      }

      // collect all audits for these actors/resources and assert no sentinel leakage
      const audits = await prisma.auditEvent.findMany({
        where: {
          OR: [
            { actorId: { in: [therapist.id, customer.id, otherTherapist.id, admin.id] } },
            { resourceId: { in: [enc.id, booking.id] } },
          ],
        },
      });
      const serialized = JSON.stringify(audits.map((a) => a.metadata ?? {}));
      assertNoSentinels(serialized, sentinels);

      // no sensitive metadata keys
      for (const a of audits) {
        const keys = flattenKeys(a.metadata ?? {});
        for (const k of keys) {
          assert.equal(
            /pass|token|secret|authorization|cookie|hash|address|notes|assessment|complaint|history|findings|goals|interventions|outcome|progress|summary|session|response|followUp|follow_up|diagnosis|clinical/i.test(
              k,
            ),
            false,
            `sensitive key leaked in audit metadata: ${k} (action=${a.action})`,
          );
        }
      }
    });
    it('8. concurrency: parallel progress and assessment revisions produce distinct versions', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt] = await Promise.all([loginDirect(admin), loginDirect(customer), loginDirect(therapist)]);
      const service = await makeService();

      const booking = await createBooking(tc.accessToken, service.id, '2034-08-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, booking.id);
      await assignBooking(ta.accessToken, booking.id, { therapistId: therapist.id, reason: 'conc' });
      await setStatus(tt.accessToken, booking.id, 'IN_PROGRESS');
      const encRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: booking.id } });
      assert.equal(encRes.status, 201, JSON.stringify(encRes.body));
      const enc = encRes.body;
      created.encounters.add(enc.id);

      // parallel progress x2
      const [pA, pB] = await Promise.all([
        api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'concurrent progress A' } }),
        api(`/encounters/${enc.id}/progress`, { method: 'POST', token: tt.accessToken, body: { sessionSummary: 'concurrent progress B' } }),
      ]);
      assert.equal(pA.status, 201, JSON.stringify(pA.body));
      assert.equal(pB.status, 201, JSON.stringify(pB.body));
      const progressVersions = [pA.body.version, pB.body.version].sort((a, b) => a - b);
      assert.deepEqual(progressVersions, [1, 2]);
      const progressRows = await prisma.clinicalProgressRevision.findMany({
        where: { encounterId: enc.id },
        orderBy: { version: 'asc' },
      });
      assert.equal(progressRows.length, 2);
      assert.deepEqual(progressRows.map((r) => r.version), [1, 2]);

      // parallel assessments x2
      const [aA, aB] = await Promise.all([
        api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: tt.accessToken, body: { chiefComplaint: 'concurrent assessment A' } }),
        api(`/encounters/${enc.id}/assessments`, { method: 'POST', token: tt.accessToken, body: { chiefComplaint: 'concurrent assessment B' } }),
      ]);
      assert.equal(aA.status, 201, JSON.stringify(aA.body));
      assert.equal(aB.status, 201, JSON.stringify(aB.body));
      const assessVersions = [aA.body.version, aB.body.version].sort((a, b) => a - b);
      assert.deepEqual(assessVersions, [1, 2]);
      const assessRows = await prisma.clinicalAssessmentRevision.findMany({
        where: { encounterId: enc.id },
        orderBy: { version: 'asc' },
      });
      assert.equal(assessRows.length, 2);
      assert.deepEqual(assessRows.map((r) => r.version), [1, 2]);
    });

    it('9. transaction rollback on audit failure (encounter/assessment/progress/status)', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc, tt] = await Promise.all([loginDirect(admin), loginDirect(customer), loginDirect(therapist)]);
      const service = await makeService();

      const originalAudit = clinicalService.audit;

      // --- encounter create rollback ---
      const bCreate = await createBooking(tc.accessToken, service.id, '2034-09-01T08:00:00.000Z');
      await confirmBooking(ta.accessToken, bCreate.id);
      await assignBooking(ta.accessToken, bCreate.id, { therapistId: therapist.id, reason: 'rb-create' });
      await setStatus(tt.accessToken, bCreate.id, 'IN_PROGRESS');

      let createAuditHadTx = false;
      clinicalService.audit = {
        record: async (entry, client) => {
          if (entry.action === 'CLINICAL_ENCOUNTER_CREATED') {
            createAuditHadTx = Boolean(client);
            throw new Error('INJECTED_ENCOUNTER_CREATE_AUDIT_FAILURE');
          }
          return originalAudit.record(entry, client);
        },
      };
      try {
        await assert.rejects(
          clinicalService.create({ id: therapist.id, role: 'FISIOTERAPIS' }, { bookingId: bCreate.id }),
          /INJECTED_ENCOUNTER_CREATE_AUDIT_FAILURE/,
        );
      } finally {
        clinicalService.audit = originalAudit;
      }
      assert.equal(createAuditHadTx, true, 'create audit must receive tx client');
      assert.equal(await prisma.clinicalEncounter.count({ where: { bookingId: bCreate.id } }), 0);
      assert.equal(await prisma.encounterStatusHistory.count({ where: { changedById: therapist.id, reason: 'ENCOUNTER_CREATED', encounter: { bookingId: bCreate.id } } }), 0);
      assert.equal(
        await prisma.auditEvent.count({ where: { action: 'CLINICAL_ENCOUNTER_CREATED', actorId: therapist.id, metadata: { path: ['bookingId'], equals: bCreate.id } } }),
        0,
      );

      // create a real encounter for remaining rollback checks
      const booking = await createBooking(tc.accessToken, service.id, '2034-09-01T10:00:00.000Z');
      await confirmBooking(ta.accessToken, booking.id);
      await assignBooking(ta.accessToken, booking.id, { therapistId: therapist.id, reason: 'rb-main' });
      await setStatus(tt.accessToken, booking.id, 'IN_PROGRESS');
      const encRes = await api('/encounters', { method: 'POST', token: tt.accessToken, body: { bookingId: booking.id } });
      assert.equal(encRes.status, 201, JSON.stringify(encRes.body));
      const enc = encRes.body;
      created.encounters.add(enc.id);

      // --- progress create rollback ---
      clinicalService.audit = {
        record: async (entry, client) => {
          if (entry.action === 'CLINICAL_PROGRESS_CREATED') {
            throw new Error('INJECTED_PROGRESS_CREATE_AUDIT_FAILURE');
          }
          return originalAudit.record(entry, client);
        },
      };
      try {
        await assert.rejects(
          clinicalService.addProgress({ id: therapist.id, role: 'FISIOTERAPIS' }, enc.id, { sessionSummary: 'should rollback' }),
          /INJECTED_PROGRESS_CREATE_AUDIT_FAILURE/,
        );
      } finally {
        clinicalService.audit = originalAudit;
      }
      assert.equal(await prisma.clinicalProgressRevision.count({ where: { encounterId: enc.id } }), 0);
      // latest version unchanged (none)
      const latestProgress = await prisma.clinicalProgressRevision.findFirst({ where: { encounterId: enc.id }, orderBy: { version: 'desc' } });
      assert.equal(latestProgress, null);

      // --- encounter closed rollback ---
      const historyBeforeClose = await prisma.encounterStatusHistory.count({ where: { encounterId: enc.id } });
      clinicalService.audit = {
        record: async (entry, client) => {
          if (entry.action === 'CLINICAL_ENCOUNTER_CLOSED') {
            throw new Error('INJECTED_ENCOUNTER_CLOSED_AUDIT_FAILURE');
          }
          return originalAudit.record(entry, client);
        },
      };
      try {
        await assert.rejects(
          clinicalService.updateStatus({ id: therapist.id, role: 'FISIOTERAPIS' }, enc.id, { status: 'COMPLETED', reason: 'should rollback' }),
          /INJECTED_ENCOUNTER_CLOSED_AUDIT_FAILURE/,
        );
      } finally {
        clinicalService.audit = originalAudit;
      }
      const afterCloseFail = await prisma.clinicalEncounter.findUnique({ where: { id: enc.id } });
      assert.equal(afterCloseFail.status, 'IN_PROGRESS');
      assert.equal(afterCloseFail.completedAt, null);
      assert.equal(afterCloseFail.cancelledAt, null);
      assert.equal(await prisma.encounterStatusHistory.count({ where: { encounterId: enc.id } }), historyBeforeClose);
      assert.equal(
        await prisma.auditEvent.count({ where: { action: 'CLINICAL_ENCOUNTER_CLOSED', resourceId: enc.id } }),
        0,
      );

      // --- assessment create rollback ---
      clinicalService.audit = {
        record: async (entry, client) => {
          if (entry.action === 'CLINICAL_ASSESSMENT_CREATED') {
            throw new Error('INJECTED_ASSESSMENT_CREATE_AUDIT_FAILURE');
          }
          return originalAudit.record(entry, client);
        },
      };
      try {
        await assert.rejects(
          clinicalService.addAssessment({ id: therapist.id, role: 'FISIOTERAPIS' }, enc.id, { chiefComplaint: 'should rollback' }),
          /INJECTED_ASSESSMENT_CREATE_AUDIT_FAILURE/,
        );
      } finally {
        clinicalService.audit = originalAudit;
      }
      assert.equal(await prisma.clinicalAssessmentRevision.count({ where: { encounterId: enc.id } }), 0);
      const latestAssess = await prisma.clinicalAssessmentRevision.findFirst({ where: { encounterId: enc.id }, orderBy: { version: 'desc' } });
      assert.equal(latestAssess, null);
    });
  },
);

