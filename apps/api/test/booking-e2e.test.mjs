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
const { AuditService } = require('../dist/auth/audit.service.js');
const { BookingsService } = require('../dist/bookings/bookings.service.js');

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');
const seedPath = path.join(apiDir, 'prisma', 'seed.mjs');
const prismaCli = require.resolve('prisma/build/index.js');

const PASSWORD = 'P3Password!23456';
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
};

let app = null;
let baseUrl = '';
let authService = null;
let auditService = null;
let bookingsService = null;

function decodeJwt(token) {
  return JSON.parse(
    Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
  );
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
  const email = `p3-${randomUUID()}@example.test`;
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: {
      email,
      fullName: `SYNTHETIC P3 ${role}`,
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
    { userAgent: 'ksbone-p3-e2e' },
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
      name: `SYNTHETIC P3 Service ${id.slice(0, 8)}`,
      description: 'Deskripsi layanan sintetis Phase 3 (bukan klaim klinis).',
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
      address: 'Jl. Sintetis Phase 3 No. 1, Jakarta',
      notes: 'Catatan sintetis Phase 3',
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

async function confirmAndAssign(adminToken, customerToken, serviceId, scheduledAt, therapistId, note = '') {
  const booking = await createBooking(customerToken, serviceId, scheduledAt, {
    notes: `synthetic fixture ${note}`.trim(),
  });
  await confirmBooking(adminToken, booking.id);
  const assigned = await assignBooking(adminToken, booking.id, {
    therapistId,
    reason: `Penugasan sintetis ${note}`.trim(),
  });
  return assigned;
}

describe(
  'Phase 3 service catalog, booking workflow and therapist assignment E2E',
  {
    skip:
      !isLocal &&
      'DATABASE_URL must point to local PostgreSQL (localhost/127.0.0.1/::1)',
  },
  () => {
    before(async () => {
      const env = { ...process.env };
      execFileSync(
        process.execPath,
        [prismaCli, 'migrate', 'deploy', '--schema', schemaPath],
        { cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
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
      auditService = app.get(AuditService);
      bookingsService = app.get(BookingsService);
    });

    after(async () => {
      try {
        const userIds = [...created.users];
        if (prisma && userIds.length) {
          const dbSessions = await prisma.authSession.findMany({
            where: { userId: { in: userIds } },
            select: { id: true },
          });
          const sessionIds = [
            ...new Set([
              ...created.sessions,
              ...dbSessions.map((s) => s.id),
            ]),
          ];
          const dbBookings = await prisma.booking.findMany({
            where: { customerId: { in: userIds } },
            select: { id: true },
          });
          const bookingIds = [
            ...new Set([...created.bookings, ...dbBookings.map((b) => b.id)]),
          ];
          const resourceIds = [
            ...new Set([
              ...userIds,
              ...sessionIds,
              ...bookingIds,
              ...created.services,
            ]),
          ];
          await prisma.auditEvent.deleteMany({
            where: {
              OR: [
                { actorId: { in: userIds } },
                { resourceId: { in: resourceIds } },
              ],
            },
          });
          if (bookingIds.length) {
            await prisma.payment.deleteMany({
              where: { bookingId: { in: bookingIds } },
            });
            await prisma.booking.deleteMany({
              where: { id: { in: bookingIds } },
            });
          }
          await prisma.authSession.deleteMany({
            where: {
              OR: [{ userId: { in: userIds } }, { id: { in: sessionIds } }],
            },
          });
          await prisma.user.deleteMany({ where: { id: { in: userIds } } });
        }
        if (prisma && created.services.size) {
          await prisma.service.deleteMany({
            where: { id: { in: [...created.services] } },
          });
        }
      } catch (error) {
        console.error('Phase 3 E2E cleanup error:', error?.message ?? error);
      } finally {
        if (app) await app.close();
        if (prisma) await prisma.$disconnect();
      }
    });

    it('1. service catalog CRUD, validation, active/inactive visibility and role guards', async () => {
      const [admin, superadmin, customer, therapist, fat, management] =
        await Promise.all([
          makeUser({ role: 'ADMIN' }),
          makeUser({ role: 'SUPERADMIN' }),
          makeUser({ role: 'CUSTOMER' }),
          makeUser({ role: 'FISIOTERAPIS' }),
          makeUser({ role: 'FAT' }),
          makeUser({ role: 'MANAGEMENT' }),
        ]);
      const [ta, tsa, tc, tt, tfat, tmg] = await Promise.all([
        loginDirect(admin),
        loginDirect(superadmin),
        loginDirect(customer),
        loginDirect(therapist),
        loginDirect(fat),
        loginDirect(management),
      ]);

      const validBody = {
        name: 'SYNTHETIC Katalog Phase 3',
        description: 'Deskripsi katalog sintetis tanpa klaim klinis.',
        durationMinutes: 60,
        priceIdr: 150000,
      };

      for (const badBody of [
        { ...validBody, priceIdr: -1 },
        { ...validBody, durationMinutes: 0 },
        { ...validBody, durationMinutes: 1441 },
        { ...validBody, priceIdr: 12.5 },
        { ...validBody, name: 'x' },
        { ...validBody, protocol: 'klaim klinis otomatis' },
      ]) {
        const bad = await api('/services', {
          method: 'POST',
          token: ta.accessToken,
          body: badBody,
        });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
      }

      for (const [label, token] of [
        ['CUSTOMER', tc.accessToken],
        ['FISIOTERAPIS', tt.accessToken],
        ['FAT', tfat.accessToken],
        ['MANAGEMENT', tmg.accessToken],
      ]) {
        const denied = await api('/services', {
          method: 'POST',
          token,
          body: validBody,
        });
        assert.equal(denied.status, 403, `${label} POST /services must be 403`);
      }

      const createRes = await api('/services', {
        method: 'POST',
        token: ta.accessToken,
        body: validBody,
      });
      assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
      const svc = createRes.body;
      created.services.add(svc.id);
      assert.equal(svc.name, validBody.name);
      assert.equal(svc.description, validBody.description);
      assert.equal(svc.durationMinutes, 60);
      assert.equal(svc.priceIdr, 150000);
      assert.equal(svc.active, true);

      const superCreate = await api('/services', {
        method: 'POST',
        token: tsa.accessToken,
        body: { ...validBody, name: 'SYNTHETIC Katalog Superadmin' },
      });
      assert.equal(superCreate.status, 201);
      created.services.add(superCreate.body.id);

      const patchRes = await api(`/services/${svc.id}`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: {
          description: 'Deskripsi katalog sintetis diperbarui.',
          durationMinutes: 45,
          priceIdr: 175000,
          active: false,
        },
      });
      assert.equal(patchRes.status, 200, JSON.stringify(patchRes.body));
      assert.equal(patchRes.body.durationMinutes, 45);
      assert.equal(patchRes.body.priceIdr, 175000);
      assert.equal(patchRes.body.active, false);
      assert.equal(patchRes.body.name, validBody.name);

      assert.equal(
        (
          await api(`/services/${svc.id}`, {
            method: 'PATCH',
            token: ta.accessToken,
            body: {},
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await api(`/services/${svc.id}`, {
            method: 'PATCH',
            token: ta.accessToken,
            body: { durationMinutes: 1441 },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await api(`/services/${randomUUID()}`, {
            method: 'PATCH',
            token: ta.accessToken,
            body: { active: true },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await api('/services/not-a-uuid', {
            method: 'PATCH',
            token: ta.accessToken,
            body: { active: true },
          })
        ).status,
        400,
      );

      const customerList = await api('/services', { token: tc.accessToken });
      assert.equal(customerList.status, 200);
      assert.ok(customerList.body.every((s) => s.active === true));
      assert.ok(!customerList.body.some((s) => s.id === svc.id));

      const customerIncludeInactive = await api(
        '/services?includeInactive=true',
        { token: tc.accessToken },
      );
      assert.equal(customerIncludeInactive.status, 403);
      assert.equal(
        (await api(`/services/${svc.id}`, { token: tc.accessToken })).status,
        404,
      );

      const adminList = await api('/services?includeInactive=true', {
        token: ta.accessToken,
      });
      assert.equal(adminList.status, 200);
      assert.ok(adminList.body.some((s) => s.id === svc.id));
      const adminGet = await api(`/services/${svc.id}`, {
        token: ta.accessToken,
      });
      assert.equal(adminGet.status, 200);
      assert.equal(adminGet.body.active, false);

      for (const token of [tfat.accessToken, tmg.accessToken]) {
        const deniedList = await api('/services', { token });
        assert.equal(deniedList.status, 403);
        assert.equal(
          (await api(`/services/${svc.id}`, { token })).status,
          403,
        );
      }

      const reactivated = await api(`/services/${svc.id}`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { active: true },
      });
      assert.equal(reactivated.status, 200);
      assert.equal(reactivated.body.active, true);

      const auditCreated = await prisma.auditEvent.count({
        where: {
          action: 'SERVICE_CREATED',
          actorId: admin.id,
          resourceId: svc.id,
        },
      });
      const auditUpdated = await prisma.auditEvent.count({
        where: {
          action: 'SERVICE_UPDATED',
          actorId: admin.id,
          resourceId: svc.id,
        },
      });
      assert.equal(auditCreated, 1);
      assert.equal(auditUpdated, 2);
      assert.ok(
        (await prisma.auditEvent.count({
          where: {
            action: 'ACCESS_DENIED',
            actorId: { in: [fat.id, management.id] },
          },
        })) >= 4,
      );
    });

    it('2. customer booking creation, snapshot immutability, idempotency and validation', async () => {
      const [admin, customer1, customer2] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
      ]);
      const [ta, tc1, tc2] = await Promise.all([
        loginDirect(admin),
        loginDirect(customer1),
        loginDirect(customer2),
      ]);
      const service = await makeService({
        name: 'SYNTHETIC Snapshot Service',
        description: 'Deskripsi snapshot sintetis awal.',
        durationMinutes: 60,
        priceIdr: 175000,
      });

      const body = {
        serviceId: service.id,
        scheduledAt: '2032-04-01T08:00:00.000Z',
        address: 'Jl. Sintetis Phase 3 No. 2, Jakarta',
        notes: 'Catatan sintetis phase 3',
      };
      const idemKey = `p3-idem-${randomUUID()}`;
      const createRes = await api('/bookings', {
        method: 'POST',
        token: tc1.accessToken,
        headers: { 'idempotency-key': idemKey },
        body,
      });
      assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
      const b1 = createRes.body;
      created.bookings.add(b1.id);
      assert.equal(b1.customerId, customer1.id);
      assert.equal(b1.status, 'REQUESTED');
      assert.equal(b1.priceSnapshotIdr, 175000);
      assert.equal(b1.serviceNameSnapshot, 'SYNTHETIC Snapshot Service');
      assert.equal(b1.serviceDurationMinutesSnapshot, 60);
      assert.equal(
        b1.serviceDescriptionSnapshot,
        'Deskripsi snapshot sintetis awal.',
      );

      const replay = await api('/bookings', {
        method: 'POST',
        token: tc1.accessToken,
        headers: { 'idempotency-key': idemKey },
        body,
      });
      assert.equal(replay.status, 201, JSON.stringify(replay.body));
      assert.equal(replay.body.id, b1.id);
      assert.equal(
        await prisma.booking.count({ where: { customerId: customer1.id } }),
        1,
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_CREATED',
            actorId: customer1.id,
            resourceId: b1.id,
          },
        }),
        1,
      );

      const idemConflict = await api('/bookings', {
        method: 'POST',
        token: tc1.accessToken,
        headers: { 'idempotency-key': idemKey },
        body: { ...body, notes: 'payload berbeda' },
      });
      assert.equal(idemConflict.status, 409);
      assert.equal(
        await prisma.booking.count({ where: { customerId: customer1.id } }),
        1,
      );

      for (const headers of [
        { 'idempotency-key': 'short' },
        { 'idempotency-key': 'bad key with spaces!!' },
      ]) {
        const r = await api('/bookings', {
          method: 'POST',
          token: tc1.accessToken,
          headers,
          body,
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
      }

      const invalidPayloads = [
        { ...body, scheduledAt: '2020-01-01T08:00:00.000Z' },
        { ...body, scheduledAt: 'not-a-date' },
        { ...body, address: 'short' },
        { ...body, serviceId: randomUUID() },
        {
          ...body,
          priceSnapshotIdr: 1,
          status: 'COMPLETED',
          customerId: customer2.id,
        },
      ];
      for (const invalid of invalidPayloads) {
        const r = await api('/bookings', {
          method: 'POST',
          token: tc1.accessToken,
          body: invalid,
        });
        assert.ok(
          [400, 404].includes(r.status),
          `expected 400/404 got ${r.status}: ${JSON.stringify(r.body)}`,
        );
      }
      assert.equal(
        await prisma.booking.count({ where: { customerId: customer1.id } }),
        1,
      );

      const patchedService = await api(`/services/${service.id}`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: {
          name: 'SYNTHETIC Snapshot Service Updated',
          description: 'Deskripsi snapshot sintetis baru.',
          durationMinutes: 45,
          priceIdr: 250000,
        },
      });
      assert.equal(patchedService.status, 200, JSON.stringify(patchedService.body));

      const detail = await api(`/bookings/${b1.id}`, {
        token: tc1.accessToken,
      });
      assert.equal(detail.status, 200);
      assert.equal(detail.body.priceSnapshotIdr, 175000);
      assert.equal(detail.body.serviceNameSnapshot, 'SYNTHETIC Snapshot Service');
      assert.equal(detail.body.serviceDurationMinutesSnapshot, 60);
      assert.equal(
        detail.body.serviceDescriptionSnapshot,
        'Deskripsi snapshot sintetis awal.',
      );
      assert.ok(Array.isArray(detail.body.statusHistory));
      assert.equal(detail.body.statusHistory.length, 1);
      assert.equal(detail.body.statusHistory[0].fromStatus, null);
      assert.equal(detail.body.statusHistory[0].toStatus, 'REQUESTED');
      assert.equal('assignmentHistory' in detail.body, false);

      const c2Booking = await createBooking(
        tc2.accessToken,
        service.id,
        '2032-04-02T08:00:00.000Z',
      );
      assert.equal(c2Booking.priceSnapshotIdr, 250000);
      assert.equal(
        c2Booking.serviceNameSnapshot,
        'SYNTHETIC Snapshot Service Updated',
      );
      assert.equal(c2Booking.serviceDurationMinutesSnapshot, 45);
      assert.equal(
        c2Booking.serviceDescriptionSnapshot,
        'Deskripsi snapshot sintetis baru.',
      );

      const otherGet = await api(`/bookings/${b1.id}`, {
        token: tc2.accessToken,
      });
      assert.equal(otherGet.status, 403);
      assert.equal(otherGet.body.message, 'Akses ditolak');
      assert.ok(
        (await prisma.auditEvent.count({
          where: { action: 'ACCESS_DENIED', actorId: customer2.id },
        })) >= 1,
      );

      const listC1 = await api('/bookings', { token: tc1.accessToken });
      assert.equal(listC1.status, 200);
      assert.ok(listC1.body.some((b) => b.id === b1.id));
      assert.ok(listC1.body.every((b) => b.customerId === customer1.id));
      const listC2 = await api('/bookings', { token: tc2.accessToken });
      assert.equal(listC2.status, 200);
      assert.ok(!listC2.body.some((b) => b.id === b1.id));
      assert.ok(listC2.body.every((b) => b.customerId === customer2.id));

      const adminDetail = await api(`/bookings/${b1.id}`, {
        token: ta.accessToken,
      });
      assert.equal(adminDetail.status, 200);
      assert.deepEqual(adminDetail.body.assignmentHistory, []);

      const deactivate = await api(`/services/${service.id}`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { active: false },
      });
      assert.equal(deactivate.status, 200);
      const inactiveBooking = await api('/bookings', {
        method: 'POST',
        token: tc2.accessToken,
        body: { ...body, scheduledAt: '2032-04-03T08:00:00.000Z' },
      });
      assert.equal(inactiveBooking.status, 404);
    });

    it('3. schedule validation prevents customer overlaps and concurrent double booking', async () => {
      const [customer, customer2, customer3] = await Promise.all([
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
      ]);
      const [tc, tc2, tc3] = await Promise.all([
        loginDirect(customer),
        loginDirect(customer2),
        loginDirect(customer3),
      ]);
      const service = await makeService({ durationMinutes: 60 });

      const first = await createBooking(
        tc.accessToken,
        service.id,
        '2032-05-01T10:00:00.000Z',
      );
      assert.equal(first.status, 'REQUESTED');

      const overlap = await api('/bookings', {
        method: 'POST',
        token: tc.accessToken,
        body: {
          serviceId: service.id,
          scheduledAt: '2032-05-01T10:30:00.000Z',
          address: 'Jl. Sintetis Overlap No. 1, Jakarta',
        },
      });
      assert.equal(overlap.status, 409, JSON.stringify(overlap.body));

      const after = await createBooking(
        tc.accessToken,
        service.id,
        '2032-05-01T11:00:00.000Z',
      );
      assert.equal(after.status, 'REQUESTED');
      const before = await createBooking(
        tc.accessToken,
        service.id,
        '2032-05-01T09:00:00.000Z',
      );
      assert.equal(before.status, 'REQUESTED');

      const concurrentBody = (suffix) => ({
        serviceId: service.id,
        scheduledAt: '2032-06-01T10:00:00.000Z',
        address: 'Jl. Sintetis Konkuren No. 1, Bandung',
        notes: `concurrent ${suffix}`,
      });
      const [r1, r2] = await Promise.all([
        api('/bookings', {
          method: 'POST',
          token: tc2.accessToken,
          headers: { 'idempotency-key': `p3-conc-${randomUUID()}` },
          body: concurrentBody('a'),
        }),
        api('/bookings', {
          method: 'POST',
          token: tc2.accessToken,
          headers: { 'idempotency-key': `p3-conc-${randomUUID()}` },
          body: concurrentBody('b'),
        }),
      ]);
      assert.deepEqual(
        [r1.status, r2.status].sort((a, b) => a - b),
        [201, 409],
        `${JSON.stringify(r1.body)} / ${JSON.stringify(r2.body)}`,
      );
      const concurrentSuccess = r1.status === 201 ? r1 : r2;
      created.bookings.add(concurrentSuccess.body.id);
      assert.equal(
        await prisma.booking.count({
          where: {
            customerId: customer2.id,
            scheduledAt: new Date('2032-06-01T10:00:00.000Z'),
          },
        }),
        1,
      );

      const sameKeyBody = {
        serviceId: service.id,
        scheduledAt: '2032-06-02T10:00:00.000Z',
        address: 'Jl. Sintetis Idempoten Konkuren No. 1, Bandung',
        notes: 'same key concurrent',
      };
      const sameKey = `p3-conc-idem-${randomUUID()}`;
      const [i1, i2] = await Promise.all([
        api('/bookings', {
          method: 'POST',
          token: tc3.accessToken,
          headers: { 'idempotency-key': sameKey },
          body: sameKeyBody,
        }),
        api('/bookings', {
          method: 'POST',
          token: tc3.accessToken,
          headers: { 'idempotency-key': sameKey },
          body: sameKeyBody,
        }),
      ]);
      assert.equal(i1.status, 201, JSON.stringify(i1.body));
      assert.equal(i2.status, 201, JSON.stringify(i2.body));
      assert.equal(i1.body.id, i2.body.id);
      created.bookings.add(i1.body.id);
      assert.equal(
        await prisma.booking.count({
          where: {
            customerId: customer3.id,
            scheduledAt: new Date('2032-06-02T10:00:00.000Z'),
          },
        }),
        1,
      );
    });

    it('4. assignment, active therapist validation, conflict prevention and history', async () => {
      const [
        admin,
        superadmin,
        customer1,
        customer2,
        therapist1,
        therapist2,
        therapistInactive,
        therapistPending,
      ] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'SUPERADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
        makeUser({ role: 'FISIOTERAPIS' }),
        makeUser({ role: 'FISIOTERAPIS', status: 'SUSPENDED' }),
        makeUser({ role: 'FISIOTERAPIS', status: 'PENDING' }),
      ]);
      const [ta, tsa, tc1, tc2, tt1, tt2] = await Promise.all([
        loginDirect(admin),
        loginDirect(superadmin),
        loginDirect(customer1),
        loginDirect(customer2),
        loginDirect(therapist1),
        loginDirect(therapist2),
      ]);
      const service = await makeService({ durationMinutes: 60 });

      const bReq = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-07-01T05:00:00.000Z',
      );
      const b1 = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-07-01T08:00:00.000Z',
      );
      const b2 = await createBooking(
        tc2.accessToken,
        service.id,
        '2032-07-01T08:30:00.000Z',
      );
      const b3 = await createBooking(
        tc2.accessToken,
        service.id,
        '2032-07-01T10:00:00.000Z',
      );
      for (const b of [b1, b2, b3]) {
        await confirmBooking(ta.accessToken, b.id);
      }

      const reqAssign = await api(`/bookings/${bReq.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: { therapistId: therapist1.id },
      });
      assert.equal(reqAssign.status, 409, JSON.stringify(reqAssign.body));

      for (const [label, therapistId, expected] of [
        ['unknown', randomUUID(), 400],
        ['non-therapist customer', customer1.id, 400],
        ['suspended therapist', therapistInactive.id, 409],
        ['pending therapist', therapistPending.id, 409],
      ]) {
        const r = await api(`/bookings/${b1.id}/assign`, {
          method: 'POST',
          token: ta.accessToken,
          body: { therapistId },
        });
        assert.equal(
          r.status,
          expected,
          `${label} expected ${expected}, got ${r.status}: ${JSON.stringify(r.body)}`,
        );
      }

      for (const token of [tc1.accessToken, tt1.accessToken]) {
        const denied = await api(`/bookings/${b1.id}/assign`, {
          method: 'POST',
          token,
          body: { therapistId: therapist1.id },
        });
        assert.equal(denied.status, 403);
      }

      const firstAssign = await api(`/bookings/${b1.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: {
          therapistId: therapist1.id,
          reason: 'Penugasan pertama sintetis',
        },
      });
      assert.equal(firstAssign.status, 200, JSON.stringify(firstAssign.body));
      assert.equal(firstAssign.body.status, 'ASSIGNED');
      assert.equal(firstAssign.body.therapistId, therapist1.id);

      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_ASSIGNED',
            actorId: admin.id,
            resourceId: b1.id,
          },
        }),
        1,
      );

      const b1Detail1 = await api(`/bookings/${b1.id}`, {
        token: ta.accessToken,
      });
      assert.equal(b1Detail1.status, 200);
      assert.equal(b1Detail1.body.assignmentHistory.length, 1);
      const firstHistory = b1Detail1.body.assignmentHistory[0];
      assert.equal(firstHistory.therapistId, therapist1.id);
      assert.equal(firstHistory.assignedById, admin.id);
      assert.equal(firstHistory.reason, 'Penugasan pertama sintetis');
      assert.equal(firstHistory.endedAt, null);
      assert.equal(firstHistory.endedReason, null);
      assert.ok(firstHistory.assignedAt);
      assert.equal(
        b1Detail1.body.statusHistory.at(-1).fromStatus,
        'CONFIRMED',
      );
      assert.equal(b1Detail1.body.statusHistory.at(-1).toStatus, 'ASSIGNED');

      const doubleAssign = await api(`/bookings/${b1.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: { therapistId: therapist1.id },
      });
      assert.equal(doubleAssign.status, 409);

      const reassignNoReason = await api(`/bookings/${b1.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: { therapistId: therapist2.id },
      });
      assert.equal(reassignNoReason.status, 400);

      const statusHistoryCountBefore = b1Detail1.body.statusHistory.length;
      const reassign = await api(`/bookings/${b1.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: {
          therapistId: therapist2.id,
          reason: 'Penggantian sintetis',
        },
      });
      assert.equal(reassign.status, 200, JSON.stringify(reassign.body));
      assert.equal(reassign.body.therapistId, therapist2.id);
      assert.equal(reassign.body.status, 'ASSIGNED');

      const b1Detail2 = await api(`/bookings/${b1.id}`, {
        token: ta.accessToken,
      });
      assert.equal(b1Detail2.body.assignmentHistory.length, 2);
      const [oldAssignment, newAssignment] = b1Detail2.body.assignmentHistory;
      assert.equal(oldAssignment.therapistId, therapist1.id);
      assert.ok(oldAssignment.endedAt);
      assert.equal(oldAssignment.endedReason, 'Penggantian sintetis');
      assert.equal(newAssignment.therapistId, therapist2.id);
      assert.equal(newAssignment.reason, 'Penggantian sintetis');
      assert.equal(newAssignment.endedAt, null);
      assert.equal(
        b1Detail2.body.statusHistory.length,
        statusHistoryCountBefore,
      );

      const reassignAudits = await prisma.auditEvent.findMany({
        where: {
          action: 'BOOKING_REASSIGNED',
          actorId: admin.id,
          resourceId: b1.id,
        },
      });
      assert.equal(reassignAudits.length, 1);
      assert.equal(reassignAudits[0].metadata.fromTherapistId, therapist1.id);
      assert.equal(reassignAudits[0].metadata.toTherapistId, therapist2.id);
      assert.equal(reassignAudits[0].metadata.reason, 'Penggantian sintetis');

      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: tt1.accessToken })).status,
        403,
      );
      const listT1 = await api('/bookings', { token: tt1.accessToken });
      assert.equal(listT1.status, 200);
      assert.ok(!listT1.body.some((b) => b.id === b1.id));
      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: tt2.accessToken })).status,
        200,
      );
      const listT2 = await api('/bookings', { token: tt2.accessToken });
      assert.ok(listT2.body.some((b) => b.id === b1.id));

      const c1Detail = await api(`/bookings/${b1.id}`, {
        token: tc1.accessToken,
      });
      assert.equal(c1Detail.status, 200);
      assert.equal('assignmentHistory' in c1Detail.body, false);

      const conflictAssign = await api(`/bookings/${b2.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: { therapistId: therapist2.id },
      });
      assert.equal(conflictAssign.status, 409);

      await assignBooking(ta.accessToken, b2.id, {
        therapistId: therapist1.id,
        reason: 'Tanpa bentrok dengan t1',
      });
      await assignBooking(ta.accessToken, b3.id, {
        therapistId: therapist1.id,
        reason: 'Sesi berikutnya tanpa bentrok',
      });

      const superReassign = await api(`/bookings/${b3.id}/assign`, {
        method: 'POST',
        token: tsa.accessToken,
        body: {
          therapistId: therapist2.id,
          reason: 'Reassign oleh superadmin sintetis',
        },
      });
      assert.equal(superReassign.status, 200, JSON.stringify(superReassign.body));
      assert.equal(superReassign.body.therapistId, therapist2.id);
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_REASSIGNED',
            actorId: superadmin.id,
            resourceId: b3.id,
          },
        }),
        1,
      );
      const sameTherapist = await api(`/bookings/${b3.id}/assign`, {
        method: 'POST',
        token: tsa.accessToken,
        body: {
          therapistId: therapist2.id,
          reason: 'Duplikat sintetis',
        },
      });
      assert.equal(sameTherapist.status, 409);

      const directory = await api('/users/therapists', {
        token: ta.accessToken,
      });
      assert.equal(directory.status, 200);
      assert.ok(directory.body.some((u) => u.id === therapist1.id));
      assert.ok(directory.body.some((u) => u.id === therapist2.id));
      assert.ok(directory.body.every((u) => !('email' in u)));
      assert.ok(!directory.body.some((u) => u.id === therapistInactive.id));
      assert.ok(!directory.body.some((u) => u.id === customer1.id));
      assert.equal(
        (await api('/users/therapists', { token: tsa.accessToken })).status,
        200,
      );
      for (const token of [tc1.accessToken, tt1.accessToken]) {
        assert.equal(
          (await api('/users/therapists', { token })).status,
          403,
        );
      }
      assert.ok(
        (await prisma.auditEvent.count({
          where: { action: 'ACCESS_DENIED', actorId: therapist1.id },
        })) >= 1,
      );
    });

    it('5. status transitions are server-validated with history and audit', async () => {
      const [admin, customer1, customer2, therapist1, therapist2] =
        await Promise.all([
          makeUser({ role: 'ADMIN' }),
          makeUser({ role: 'CUSTOMER' }),
          makeUser({ role: 'CUSTOMER' }),
          makeUser({ role: 'FISIOTERAPIS' }),
          makeUser({ role: 'FISIOTERAPIS' }),
        ]);
      const [ta, tc1, tc2, tt1, tt2] = await Promise.all([
        loginDirect(admin),
        loginDirect(customer1),
        loginDirect(customer2),
        loginDirect(therapist1),
        loginDirect(therapist2),
      ]);
      const service = await makeService({ durationMinutes: 60 });

      const bAdmin = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-09-01T08:00:00.000Z',
      );
      const invalidFirst = await api(`/bookings/${bAdmin.id}/status`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      assert.equal(invalidFirst.status, 403);
      assert.equal(
        (
          await prisma.booking.findUnique({ where: { id: bAdmin.id } })
        ).status,
        'REQUESTED',
      );
      assert.ok(
        (await prisma.auditEvent.count({
          where: {
            action: 'ACCESS_DENIED',
            actorId: admin.id,
            resourceId: bAdmin.id,
          },
        })) >= 1,
      );
      for (const body of [{ status: 'ASSIGNED' }, { status: 'CANCELLED' }]) {
        const rejected = await api(`/bookings/${bAdmin.id}/status`, {
          method: 'PATCH',
          token: ta.accessToken,
          body,
        });
        assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
      }
      const confirm = await api(`/bookings/${bAdmin.id}/status`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { status: 'CONFIRMED', reason: 'Konfirmasi sintetis' },
      });
      assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
      assert.equal(confirm.body.status, 'CONFIRMED');
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_STATUS_CHANGED',
            actorId: admin.id,
            resourceId: bAdmin.id,
          },
        }),
        1,
      );
      assert.equal(
        (
          await api(`/bookings/${bAdmin.id}/status`, {
            method: 'PATCH',
            token: ta.accessToken,
            body: { status: 'CONFIRMED' },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await api(`/bookings/${bAdmin.id}/status`, {
            method: 'PATCH',
            token: ta.accessToken,
            body: { status: 'IN_PROGRESS' },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await api(`/bookings/${bAdmin.id}/status`, {
            method: 'PATCH',
            token: tc1.accessToken,
            body: { status: 'COMPLETED' },
          })
        ).status,
        403,
      );

      const bTherapist = await confirmAndAssign(
        ta.accessToken,
        tc2.accessToken,
        service.id,
        '2032-09-01T10:00:00.000Z',
        therapist1.id,
        'status-flow',
      );
      assert.equal(bTherapist.status, 'ASSIGNED');

      const wrongTherapist = await api(`/bookings/${bTherapist.id}/status`, {
        method: 'PATCH',
        token: tt2.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      assert.equal(wrongTherapist.status, 403);
      assert.equal(
        (await prisma.booking.findUnique({ where: { id: bTherapist.id } }))
          .status,
        'ASSIGNED',
      );

      const start = await api(`/bookings/${bTherapist.id}/status`, {
        method: 'PATCH',
        token: tt1.accessToken,
        body: { status: 'IN_PROGRESS', reason: 'Mulai kunjungan sintetis' },
      });
      assert.equal(start.status, 200, JSON.stringify(start.body));
      assert.equal(start.body.status, 'IN_PROGRESS');

      const complete = await api(`/bookings/${bTherapist.id}/status`, {
        method: 'PATCH',
        token: tt1.accessToken,
        body: { status: 'COMPLETED', reason: 'Selesai kunjungan sintetis' },
      });
      assert.equal(complete.status, 200, JSON.stringify(complete.body));
      assert.equal(complete.body.status, 'COMPLETED');

      assert.equal(
        (
          await api(`/bookings/${bTherapist.id}/status`, {
            method: 'PATCH',
            token: tt1.accessToken,
            body: { status: 'COMPLETED' },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await api(`/bookings/${bTherapist.id}/cancel`, {
            method: 'POST',
            token: tc2.accessToken,
          })
        ).status,
        403,
      );

      const detail = await api(`/bookings/${bTherapist.id}`, {
        token: ta.accessToken,
      });
      assert.equal(detail.status, 200);
      assert.deepEqual(
        detail.body.statusHistory.map((h) => h.toStatus),
        ['REQUESTED', 'CONFIRMED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED'],
      );
      assert.equal(detail.body.statusHistory[1].reason, null);
      assert.equal(detail.body.statusHistory[2].reason, 'Penugasan sintetis status-flow');
      assert.equal(detail.body.statusHistory[3].reason, 'Mulai kunjungan sintetis');
      assert.equal(detail.body.statusHistory[4].reason, 'Selesai kunjungan sintetis');
      assert.equal(detail.body.assignmentHistory.length, 1);
      assert.ok(
        (await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_STATUS_CHANGED',
            actorId: therapist1.id,
            resourceId: bTherapist.id,
          },
        })) === 2,
      );

      const bAdminFlow = await confirmAndAssign(
        ta.accessToken,
        tc1.accessToken,
        service.id,
        '2032-09-01T12:00:00.000Z',
        therapist2.id,
        'admin-flow',
      );
      const adminStart = await api(`/bookings/${bAdminFlow.id}/status`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      assert.equal(adminStart.status, 200);
      const adminComplete = await api(`/bookings/${bAdminFlow.id}/status`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { status: 'COMPLETED' },
      });
      assert.equal(adminComplete.status, 200);
      assert.equal(adminComplete.body.status, 'COMPLETED');
    });

    it('6. reschedule rules, conflicts, ownership and audit', async () => {
      const [admin, customer1, customer2, therapist1] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc1, tc2, tt1] = await Promise.all([
        loginDirect(admin),
        loginDirect(customer1),
        loginDirect(customer2),
        loginDirect(therapist1),
      ]);
      const service = await makeService({ durationMinutes: 60 });

      const aReq = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-10-01T08:00:00.000Z',
      );
      const bOwn = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-10-02T10:00:00.000Z',
      );
      const cOther = await createBooking(
        tc2.accessToken,
        service.id,
        '2032-10-05T08:00:00.000Z',
      );

      for (const [label, scheduledAt, expected] of [
        ['past', '2020-01-01T00:00:00.000Z', 400],
        ['invalid', 'not-a-date', 400],
        ['same time', '2032-10-01T08:00:00.000Z', 400],
        ['overlap own booking', '2032-10-02T10:30:00.000Z', 409],
      ]) {
        const r = await api(`/bookings/${aReq.id}/reschedule`, {
          method: 'POST',
          token: tc1.accessToken,
          body: { scheduledAt },
        });
        assert.equal(
          r.status,
          expected,
          `${label}: expected ${expected}, got ${r.status}: ${JSON.stringify(r.body)}`,
        );
      }
      assert.equal(
        (
          await api(`/bookings/${aReq.id}/reschedule`, {
            method: 'POST',
            token: tc2.accessToken,
            body: { scheduledAt: '2032-10-03T08:00:00.000Z' },
          })
        ).status,
        403,
      );
      for (const token of [tt1.accessToken]) {
        assert.equal(
          (
            await api(`/bookings/${aReq.id}/reschedule`, {
              method: 'POST',
              token,
              body: { scheduledAt: '2032-10-03T08:00:00.000Z' },
            })
          ).status,
          403,
        );
      }

      const rescheduled = await api(`/bookings/${aReq.id}/reschedule`, {
        method: 'POST',
        token: tc1.accessToken,
        body: { scheduledAt: '2032-10-03T08:00:00.000Z' },
      });
      assert.equal(rescheduled.status, 200, JSON.stringify(rescheduled.body));
      assert.equal(
        new Date(rescheduled.body.scheduledAt).toISOString(),
        '2032-10-03T08:00:00.000Z',
      );
      const rescheduleAudit = await prisma.auditEvent.findFirst({
        where: {
          action: 'BOOKING_RESCHEDULED',
          actorId: customer1.id,
          resourceId: aReq.id,
        },
      });
      assert.ok(rescheduleAudit);
      assert.equal(
        rescheduleAudit.metadata.fromScheduledAt,
        '2032-10-01T08:00:00.000Z',
      );
      assert.equal(
        rescheduleAudit.metadata.toScheduledAt,
        '2032-10-03T08:00:00.000Z',
      );
      const afterReschedule = await api(`/bookings/${aReq.id}`, {
        token: tc1.accessToken,
      });
      assert.equal(afterReschedule.body.statusHistory.length, 1);

      const adminReschedule = await api(`/bookings/${aReq.id}/reschedule`, {
        method: 'POST',
        token: ta.accessToken,
        body: { scheduledAt: '2032-10-04T08:00:00.000Z' },
      });
      assert.equal(adminReschedule.status, 200);
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_RESCHEDULED',
            actorId: admin.id,
            resourceId: aReq.id,
          },
        }),
        1,
      );

      const dAssigned = await confirmAndAssign(
        ta.accessToken,
        tc1.accessToken,
        service.id,
        '2032-10-06T08:00:00.000Z',
        therapist1.id,
        'resched-assigned',
      );
      const dOther = await confirmAndAssign(
        ta.accessToken,
        tc2.accessToken,
        service.id,
        '2032-10-06T10:00:00.000Z',
        therapist1.id,
        'resched-other',
      );

      const therapistConflict = await api(
        `/bookings/${dAssigned.id}/reschedule`,
        {
          method: 'POST',
          token: tc1.accessToken,
          body: { scheduledAt: '2032-10-06T10:30:00.000Z' },
        },
      );
      assert.equal(therapistConflict.status, 409, JSON.stringify(therapistConflict.body));
      assert.equal(
        (
          await prisma.booking.findUnique({ where: { id: dAssigned.id } })
        ).scheduledAt.toISOString(),
        '2032-10-06T08:00:00.000Z',
      );

      const legalReschedule = await api(
        `/bookings/${dAssigned.id}/reschedule`,
        {
          method: 'POST',
          token: tc1.accessToken,
          body: { scheduledAt: '2032-10-06T12:00:00.000Z' },
        },
      );
      assert.equal(legalReschedule.status, 200);

      await api(`/bookings/${dAssigned.id}/status`, {
        method: 'PATCH',
        token: tt1.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      const inProgressReschedule = await api(
        `/bookings/${dAssigned.id}/reschedule`,
        {
          method: 'POST',
          token: tc1.accessToken,
          body: { scheduledAt: '2032-10-07T08:00:00.000Z' },
        },
      );
      assert.equal(inProgressReschedule.status, 403);

      await api(`/bookings/${dOther.id}/cancel`, {
        method: 'POST',
        token: tc2.accessToken,
      });
      const cancelledReschedule = await api(
        `/bookings/${dOther.id}/reschedule`,
        {
          method: 'POST',
          token: tc2.accessToken,
          body: { scheduledAt: '2032-10-07T10:00:00.000Z' },
        },
      );
      assert.equal(cancelledReschedule.status, 403);
      assert.ok(
        (await prisma.auditEvent.count({
          where: {
            action: 'ACCESS_DENIED',
            actorId: customer2.id,
            resourceId: dOther.id,
          },
        })) >= 1,
      );
    });

    it('7. cancellation rules, assignment cleanup, slot release and audit', async () => {
      const [admin, customer1, customer2, therapist1] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc1, tc2, tt1] = await Promise.all([
        loginDirect(admin),
        loginDirect(customer1),
        loginDirect(customer2),
        loginDirect(therapist1),
      ]);
      const service = await makeService({ durationMinutes: 60 });

      const b1 = await confirmAndAssign(
        ta.accessToken,
        tc1.accessToken,
        service.id,
        '2032-11-01T08:00:00.000Z',
        therapist1.id,
        'cancel-1',
      );
      const cancel = await api(`/bookings/${b1.id}/cancel`, {
        method: 'POST',
        token: tc1.accessToken,
      });
      assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
      assert.equal(cancel.body.status, 'CANCELLED');
      assert.equal(cancel.body.therapistId, null);

      const assignment = await prisma.assignment.findFirst({
        where: { bookingId: b1.id },
      });
      assert.ok(assignment.endedAt);
      assert.equal(assignment.endedReason, 'BOOKING_CANCELLED');

      const cancelAudit = await prisma.auditEvent.findFirst({
        where: {
          action: 'BOOKING_CANCELLED',
          actorId: customer1.id,
          resourceId: b1.id,
        },
      });
      assert.ok(cancelAudit);
      assert.equal(cancelAudit.metadata.fromStatus, 'ASSIGNED');
      assert.equal(cancelAudit.metadata.toStatus, 'CANCELLED');
      assert.equal(cancelAudit.metadata.hadTherapist, true);

      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: tt1.accessToken })).status,
        403,
      );
      const therapistList = await api('/bookings', {
        token: tt1.accessToken,
      });
      assert.ok(!therapistList.body.some((b) => b.id === b1.id));

      const adminDetail = await api(`/bookings/${b1.id}`, {
        token: ta.accessToken,
      });
      assert.equal(adminDetail.body.assignmentHistory.length, 1);
      assert.ok(adminDetail.body.assignmentHistory[0].endedAt);
      const expectedStatuses = adminDetail.body.statusHistory.map(
        (h) => h.toStatus,
      );
      assert.deepEqual(expectedStatuses, [
        'REQUESTED',
        'CONFIRMED',
        'ASSIGNED',
        'CANCELLED',
      ]);

      assert.equal(
        (
          await api(`/bookings/${b1.id}/cancel`, {
            method: 'POST',
            token: tc1.accessToken,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await api(`/bookings/${b1.id}/cancel`, {
            method: 'POST',
            token: ta.accessToken,
          })
        ).status,
        403,
      );

      const released = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-11-01T08:00:00.000Z',
      );
      assert.equal(released.status, 'REQUESTED');

      const b2 = await confirmAndAssign(
        ta.accessToken,
        tc2.accessToken,
        service.id,
        '2032-11-01T10:00:00.000Z',
        therapist1.id,
        'cancel-2',
      );
      const adminCancel = await api(`/bookings/${b2.id}/cancel`, {
        method: 'POST',
        token: ta.accessToken,
      });
      assert.equal(adminCancel.status, 200);
      assert.equal(adminCancel.body.status, 'CANCELLED');
      assert.equal(
        (await api(`/bookings/${b2.id}`, { token: tt1.accessToken })).status,
        403,
      );
      assert.equal(
        (await api('/bookings', { token: tt1.accessToken })).status,
        200,
      );

      const b3 = await createBooking(
        tc1.accessToken,
        service.id,
        '2032-11-01T12:00:00.000Z',
      );
      await confirmBooking(ta.accessToken, b3.id);
      for (const token of [tc2.accessToken, tt1.accessToken]) {
        assert.equal(
          (
            await api(`/bookings/${b3.id}/cancel`, {
              method: 'POST',
              token,
            })
          ).status,
          403,
        );
      }

      const b4 = await confirmAndAssign(
        ta.accessToken,
        tc2.accessToken,
        service.id,
        '2032-11-02T08:00:00.000Z',
        therapist1.id,
        'cancel-4',
      );
      const start = await api(`/bookings/${b4.id}/status`, {
        method: 'PATCH',
        token: tt1.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      assert.equal(start.status, 200);
      assert.equal(
        (
          await api(`/bookings/${b4.id}/cancel`, {
            method: 'POST',
            token: tc2.accessToken,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await api(`/bookings/${b4.id}/cancel`, {
            method: 'POST',
            token: ta.accessToken,
          })
        ).status,
        403,
      );
      const finish = await api(`/bookings/${b4.id}/status`, {
        method: 'PATCH',
        token: tt1.accessToken,
        body: { status: 'COMPLETED' },
      });
      assert.equal(finish.status, 200);
      assert.equal(
        (
          await api(`/bookings/${b4.id}/cancel`, {
            method: 'POST',
            token: ta.accessToken,
          })
        ).status,
        403,
      );
    });

    it('8. six-role isolation on Phase 3 endpoints', async () => {
      const [customer, therapist, admin, fat, management, superadmin, therapist2] =
        await Promise.all([
          makeUser({ role: 'CUSTOMER' }),
          makeUser({ role: 'FISIOTERAPIS' }),
          makeUser({ role: 'ADMIN' }),
          makeUser({ role: 'FAT' }),
          makeUser({ role: 'MANAGEMENT' }),
          makeUser({ role: 'SUPERADMIN' }),
          makeUser({ role: 'FISIOTERAPIS' }),
        ]);
      const [tc, tt, ta, tfat, tmg, tsa, tt2] = await Promise.all([
        loginDirect(customer),
        loginDirect(therapist),
        loginDirect(admin),
        loginDirect(fat),
        loginDirect(management),
        loginDirect(superadmin),
        loginDirect(therapist2),
      ]);
      const tokens = {
        CUSTOMER: tc.accessToken,
        FISIOTERAPIS: tt.accessToken,
        ADMIN: ta.accessToken,
        FAT: tfat.accessToken,
        MANAGEMENT: tmg.accessToken,
        SUPERADMIN: tsa.accessToken,
      };
      const service = await makeService({ durationMinutes: 60 });

      const serviceBody = {
        name: 'SYNTHETIC Role Matrix Service',
        durationMinutes: 30,
        priceIdr: 100000,
      };
      for (const role of ALL_ROLES) {
        const r = await api('/services', {
          method: 'POST',
          token: tokens[role],
          body: serviceBody,
        });
        if (role === 'ADMIN' || role === 'SUPERADMIN') {
          assert.equal(r.status, 201, `${role} create service: ${JSON.stringify(r.body)}`);
          created.services.add(r.body.id);
        } else {
          assert.equal(r.status, 403, `${role} POST /services must be 403`);
        }
      }
      for (const role of ALL_ROLES) {
        const r = await api('/services', { token: tokens[role] });
        if (role === 'FAT' || role === 'MANAGEMENT') {
          assert.equal(r.status, 403, `${role} GET /services must be 403`);
        } else {
          assert.equal(r.status, 200, `${role} GET /services: ${JSON.stringify(r.body)}`);
        }
        const d = await api('/users/therapists', { token: tokens[role] });
        if (role === 'ADMIN' || role === 'SUPERADMIN') {
          assert.equal(d.status, 200);
        } else {
          assert.equal(d.status, 403, `${role} GET /users/therapists must be 403`);
        }
      }

      const b1Body = {
        serviceId: service.id,
        scheduledAt: '2032-12-01T08:00:00.000Z',
        address: 'Jl. Sintetis Role Matrix No. 1, Jakarta',
        notes: 'role matrix b1',
      };
      for (const role of ALL_ROLES) {
        const r = await api('/bookings', {
          method: 'POST',
          token: tokens[role],
          body: b1Body,
        });
        if (role === 'CUSTOMER') {
          assert.equal(r.status, 201, JSON.stringify(r.body));
          created.bookings.add(r.body.id);
        } else {
          assert.equal(r.status, 403, `${role} POST /bookings must be 403`);
        }
      }
      const b1 = await prisma.booking.findFirst({
        where: {
          customerId: customer.id,
          scheduledAt: new Date('2032-12-01T08:00:00.000Z'),
        },
      });
      assert.ok(b1);
      await confirmBooking(ta.accessToken, b1.id);

      for (const role of ['CUSTOMER', 'FISIOTERAPIS', 'FAT', 'MANAGEMENT']) {
        const r = await api(`/bookings/${b1.id}/assign`, {
          method: 'POST',
          token: tokens[role],
          body: { therapistId: therapist.id },
        });
        assert.equal(r.status, 403, `${role} assign must be 403`);
      }
      const adminAssign = await api(`/bookings/${b1.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: { therapistId: therapist.id },
      });
      assert.equal(adminAssign.status, 200, JSON.stringify(adminAssign.body));
      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: tt2.accessToken })).status,
        403,
      );

      const b2 = await createBooking(
        tc.accessToken,
        service.id,
        '2032-12-01T10:00:00.000Z',
      );
      await confirmBooking(ta.accessToken, b2.id);
      const superAssign = await api(`/bookings/${b2.id}/assign`, {
        method: 'POST',
        token: tsa.accessToken,
        body: { therapistId: therapist.id },
      });
      assert.equal(superAssign.status, 200, JSON.stringify(superAssign.body));

      for (const role of ALL_ROLES) {
        const r = await api('/bookings', { token: tokens[role] });
        if (role === 'FAT' || role === 'MANAGEMENT') {
          assert.equal(r.status, 403, `${role} GET /bookings must be 403`);
        } else {
          assert.equal(r.status, 200);
        }
        const d = await api(`/bookings/${b1.id}`, { token: tokens[role] });
        if (role === 'FAT' || role === 'MANAGEMENT') {
          assert.equal(d.status, 403, `${role} GET /bookings/:id must be 403`);
        } else {
          assert.equal(d.status, 200, `${role} GET /bookings/:id: ${JSON.stringify(d.body)}`);
        }
      }
      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: tt2.accessToken })).status,
        403,
      );

      for (const role of ['CUSTOMER', 'FAT', 'MANAGEMENT']) {
        const r = await api(`/bookings/${b1.id}/status`, {
          method: 'PATCH',
          token: tokens[role],
          body: { status: 'IN_PROGRESS' },
        });
        assert.equal(r.status, 403, `${role} PATCH status must be 403`);
      }
      assert.equal(
        (
          await api(`/bookings/${b1.id}/status`, {
            method: 'PATCH',
            token: tt2.accessToken,
            body: { status: 'IN_PROGRESS' },
          })
        ).status,
        403,
      );
      const therapistStart = await api(`/bookings/${b1.id}/status`, {
        method: 'PATCH',
        token: tt.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      assert.equal(therapistStart.status, 200, JSON.stringify(therapistStart.body));
      const adminComplete = await api(`/bookings/${b1.id}/status`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { status: 'COMPLETED' },
      });
      assert.equal(adminComplete.status, 200, JSON.stringify(adminComplete.body));

      const superStart = await api(`/bookings/${b2.id}/status`, {
        method: 'PATCH',
        token: tsa.accessToken,
        body: { status: 'IN_PROGRESS' },
      });
      assert.equal(superStart.status, 200, JSON.stringify(superStart.body));
      const superComplete = await api(`/bookings/${b2.id}/status`, {
        method: 'PATCH',
        token: tsa.accessToken,
        body: { status: 'COMPLETED' },
      });
      assert.equal(superComplete.status, 200, JSON.stringify(superComplete.body));

      const b3 = await createBooking(
        tc.accessToken,
        service.id,
        '2032-12-02T08:00:00.000Z',
      );
      const rescheduleTimes = {
        CUSTOMER: '2032-12-03T08:00:00.000Z',
        ADMIN: '2032-12-04T08:00:00.000Z',
        SUPERADMIN: '2032-12-05T08:00:00.000Z',
      };
      for (const role of ALL_ROLES) {
        const r = await api(`/bookings/${b3.id}/reschedule`, {
          method: 'POST',
          token: tokens[role],
          body: {
            scheduledAt:
              rescheduleTimes[role] ?? '2032-12-06T08:00:00.000Z',
          },
        });
        if (rescheduleTimes[role]) {
          assert.equal(r.status, 200, `${role} reschedule: ${JSON.stringify(r.body)}`);
        } else {
          assert.equal(r.status, 403, `${role} reschedule must be 403`);
        }
      }

      const cancelFixtures = {};
      for (const [role, iso] of [
        ['CUSTOMER', '2032-12-07T08:00:00.000Z'],
        ['ADMIN', '2032-12-08T08:00:00.000Z'],
        ['SUPERADMIN', '2032-12-09T08:00:00.000Z'],
      ]) {
        cancelFixtures[role] = await createBooking(
          tc.accessToken,
          service.id,
          iso,
        );
      }
      for (const role of ['FISIOTERAPIS', 'FAT', 'MANAGEMENT']) {
        for (const target of Object.values(cancelFixtures)) {
          const denied = await api(`/bookings/${target.id}/cancel`, {
            method: 'POST',
            token: tokens[role],
          });
          assert.equal(denied.status, 403, `${role} cancel must be 403`);
        }
      }
      for (const [role, target] of Object.entries(cancelFixtures)) {
        const r = await api(`/bookings/${target.id}/cancel`, {
          method: 'POST',
          token: tokens[role],
        });
        assert.equal(r.status, 200, `${role} cancel: ${JSON.stringify(r.body)}`);
        assert.equal(r.body.status, 'CANCELLED');
      }

      const deniedActors = [
        customer,
        therapist,
        fat,
        management,
      ];
      for (const actor of deniedActors) {
        assert.ok(
          (await prisma.auditEvent.count({
            where: { action: 'ACCESS_DENIED', actorId: actor.id },
          })) >= 1,
          `expected ACCESS_DENIED audit for ${actor.role}`,
        );
      }
    });

    it('9. transaction rollback on audit failure for booking create and assignment', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta] = await Promise.all([loginDirect(admin)]);
      const service = await makeService({ durationMinutes: 60 });

      const originalAudit = bookingsService.audit;
      let createAuditHadTx = false;
      bookingsService.audit = {
        record: async (entry, client) => {
          if (entry.action === 'BOOKING_CREATED') {
            createAuditHadTx = Boolean(client);
            throw new Error('INJECTED_BOOKING_AUDIT_FAILURE');
          }
          return originalAudit.record(entry, client);
        },
      };
      try {
        await assert.rejects(
          bookingsService.create(
            { id: customer.id, role: 'CUSTOMER' },
            {
              serviceId: service.id,
              scheduledAt: '2033-01-01T08:00:00.000Z',
              address: 'Jl. Rollback Sintetis No. 1, Jakarta',
              notes: 'rollback create',
            },
          ),
          /INJECTED_BOOKING_AUDIT_FAILURE/,
        );
      } finally {
        bookingsService.audit = originalAudit;
      }
      assert.equal(createAuditHadTx, true, 'audit must receive tx client');
      assert.equal(
        await prisma.booking.count({ where: { customerId: customer.id } }),
        0,
      );
      assert.equal(
        await prisma.bookingStatusHistory.count({
          where: { changedById: customer.id },
        }),
        0,
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: { action: 'BOOKING_CREATED', actorId: customer.id },
        }),
        0,
      );

      const booking = await createBooking(
        (await loginDirect(customer)).accessToken,
        service.id,
        '2033-01-02T08:00:00.000Z',
      );
      await confirmBooking(ta.accessToken, booking.id);

      let assignAuditHadTx = false;
      bookingsService.audit = {
        record: async (entry, client) => {
          if (entry.action === 'BOOKING_ASSIGNED') {
            assignAuditHadTx = Boolean(client);
            throw new Error('INJECTED_ASSIGN_AUDIT_FAILURE');
          }
          return originalAudit.record(entry, client);
        },
      };
      try {
        await assert.rejects(
          bookingsService.assign(
            { id: admin.id, role: 'ADMIN', sessionId: 'na' },
            booking.id,
            { therapistId: therapist.id, reason: 'rollback assign' },
          ),
          /INJECTED_ASSIGN_AUDIT_FAILURE/,
        );
      } finally {
        bookingsService.audit = originalAudit;
      }
      assert.equal(assignAuditHadTx, true, 'audit must receive tx client');
      const after = await prisma.booking.findUnique({
        where: { id: booking.id },
      });
      assert.equal(after.status, 'CONFIRMED');
      assert.equal(after.therapistId, null);
      assert.equal(
        await prisma.assignment.count({ where: { bookingId: booking.id } }),
        0,
      );
      assert.equal(
        await prisma.bookingStatusHistory.count({
          where: { bookingId: booking.id, toStatus: 'ASSIGNED' },
        }),
        0,
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: { action: 'BOOKING_ASSIGNED', resourceId: booking.id },
        }),
        0,
      );
    });

    it('10. audit metadata excludes PII/secret values and sanitizes sensitive keys', async () => {
      const [admin, customer, therapist] = await Promise.all([
        makeUser({ role: 'ADMIN' }),
        makeUser({ role: 'CUSTOMER' }),
        makeUser({ role: 'FISIOTERAPIS' }),
      ]);
      const [ta, tc] = await Promise.all([
        loginDirect(admin),
        loginDirect(customer),
      ]);
      const secretDesc = 'RAHASIA_DESKRIPSI_SINTETIS_P3';
      const secretAddress = 'RAHASIA_ALAMAT_SINTETIS_P3 123';
      const secretNotes = 'RAHASIA_CATATAN_SINTETIS_P3';

      const serviceRes = await api('/services', {
        method: 'POST',
        token: ta.accessToken,
        body: {
          name: 'SYNTHETIC Audit Privacy Service',
          description: secretDesc,
          durationMinutes: 60,
          priceIdr: 120000,
        },
      });
      assert.equal(serviceRes.status, 201, JSON.stringify(serviceRes.body));
      const service = serviceRes.body;
      created.services.add(service.id);
      const servicePatch = await api(`/services/${service.id}`, {
        method: 'PATCH',
        token: ta.accessToken,
        body: { description: `${secretDesc}_UPDATED` },
      });
      assert.equal(servicePatch.status, 200);

      const bookingRes = await api('/bookings', {
        method: 'POST',
        token: tc.accessToken,
        headers: { 'idempotency-key': `p3-audit-${randomUUID()}` },
        body: {
          serviceId: service.id,
          scheduledAt: '2033-02-01T08:00:00.000Z',
          address: secretAddress,
          notes: secretNotes,
        },
      });
      assert.equal(bookingRes.status, 201, JSON.stringify(bookingRes.body));
      const booking = bookingRes.body;
      created.bookings.add(booking.id);
      await confirmBooking(ta.accessToken, booking.id);
      const assignRes = await api(`/bookings/${booking.id}/assign`, {
        method: 'POST',
        token: ta.accessToken,
        body: {
          therapistId: therapist.id,
          reason: 'Alasan operasional sintetis',
        },
      });
      assert.equal(assignRes.status, 200, JSON.stringify(assignRes.body));
      const reschedRes = await api(`/bookings/${booking.id}/reschedule`, {
        method: 'POST',
        token: tc.accessToken,
        body: { scheduledAt: '2033-02-02T08:00:00.000Z' },
      });
      assert.equal(reschedRes.status, 200, JSON.stringify(reschedRes.body));
      const cancelRes = await api(`/bookings/${booking.id}/cancel`, {
        method: 'POST',
        token: tc.accessToken,
      });
      assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body));

      const audits = await prisma.auditEvent.findMany({
        where: {
          OR: [
            { actorId: { in: [admin.id, customer.id] } },
            { resourceId: { in: [service.id, booking.id] } },
          ],
        },
      });
      const actions = new Set(audits.map((a) => a.action));
      for (const action of [
        'SERVICE_CREATED',
        'SERVICE_UPDATED',
        'BOOKING_CREATED',
        'BOOKING_STATUS_CHANGED',
        'BOOKING_ASSIGNED',
        'BOOKING_RESCHEDULED',
        'BOOKING_CANCELLED',
      ]) {
        assert.ok(actions.has(action), `missing audit action ${action}`);
      }
      const serializedAudits = JSON.stringify(audits);
      for (const forbidden of [
        secretDesc,
        secretAddress,
        secretNotes,
        PASSWORD,
        ta.accessToken,
        tc.accessToken,
        ta.refreshToken,
        tc.refreshToken,
      ]) {
        assert.ok(
          !serializedAudits.includes(forbidden),
          `audit leaked forbidden value: ${forbidden.slice(0, 24)}`,
        );
      }
      const walkKeys = (value) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
          for (const item of value) walkKeys(item);
          return;
        }
        for (const [key, val] of Object.entries(value)) {
          assert.ok(
            !/pass|token|secret|authorization|cookie|hash/i.test(key),
            `sensitive metadata key persisted: ${key}`,
          );
          walkKeys(val);
        }
      };
      for (const audit of audits) walkKeys(audit.metadata);

      await auditService.record({
        actorId: admin.id,
        action: 'PHASE3_AUDIT_SANITIZE_CHECK',
        resourceType: 'AuditCheck',
        resourceId: admin.id,
        metadata: {
          authorization: 'Bearer leak-authorization',
          password: 'leak-password',
          token: 'leak-token',
          nested: {
            refreshToken: 'leak-refresh',
            safe: 'kept-value',
          },
        },
      });
      const sanitized = await prisma.auditEvent.findFirst({
        where: {
          action: 'PHASE3_AUDIT_SANITIZE_CHECK',
          actorId: admin.id,
        },
        orderBy: { createdAt: 'desc' },
      });
      assert.ok(sanitized);
      const sanitizedJson = JSON.stringify(sanitized.metadata);
      assert.ok(!sanitizedJson.includes('leak-'));
      assert.equal(sanitized.metadata.nested.safe, 'kept-value');
    });
  },
);
