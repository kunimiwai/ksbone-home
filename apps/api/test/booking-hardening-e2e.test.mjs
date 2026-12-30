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

const { AppModule } = require('../dist/app.module.js');
const { BookingsService } = require('../dist/bookings/bookings.service.js');
const { UsersService } = require('../dist/users/users.service.js');

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');
const prismaCli = require.resolve('prisma/build/index.js');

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
};

let app = null;
let bookingsService = null;
let usersService = null;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function assertHttpStatus(err, expected) {
  assert.ok(err, 'expected promise to reject');
  const status =
    typeof err.getStatus === 'function' ? err.getStatus() : err.status;
  assert.equal(
    status,
    expected,
    `expected status ${expected}, got ${status} (${err?.message})`,
  );
  return err;
}

async function makeUser(role = 'CUSTOMER', status = 'ACTIVE') {
  const id = randomUUID();
  const user = await prisma.user.create({
    data: {
      id,
      email: `p3h-${id}@example.test`,
      fullName: `SYNTHETIC P3H ${role}`,
      passwordHash: 'synthetic-not-a-real-hash',
      role,
      status,
    },
  });
  created.users.add(user.id);
  return user;
}

async function makeService() {
  const id = randomUUID();
  const service = await prisma.service.create({
    data: {
      id,
      name: `SYNTHETIC P3H Service ${id.slice(0, 8)}`,
      description: 'Deskripsi sintetis hardening Phase 3.',
      durationMinutes: 60,
      priceIdr: 0,
      active: true,
    },
  });
  created.services.add(service.id);
  return service;
}

async function makeConfirmedBooking(customerId, serviceId, scheduledAt) {
  const id = randomUUID();
  const booking = await prisma.booking.create({
    data: {
      id,
      customerId,
      serviceId,
      scheduledAt: new Date(scheduledAt),
      address: 'Jl. Sintetis Hardening Phase 3 No. 1, Jakarta',
      notes: 'synthetic race fixture',
      status: 'CONFIRMED',
      priceSnapshotIdr: 0,
      serviceNameSnapshot: 'SYNTHETIC P3H Snapshot',
      serviceDurationMinutesSnapshot: 60,
      serviceDescriptionSnapshot: 'Deskripsi sintetis.',
    },
  });
  created.bookings.add(booking.id);
  return booking;
}

function adminPrincipal(user) {
  return { id: user.id, role: 'ADMIN', sessionId: 'synthetic-hardening' };
}

describe(
  'Phase 3 hardening — assignment role/status race and lifecycle',
  {
    skip:
      !isLocal &&
      'DATABASE_URL must point to local PostgreSQL (localhost/127.0.0.1/::1)',
  },
  () => {
    before(async () => {
      execFileSync(
        process.execPath,
        [prismaCli, 'migrate', 'deploy', '--schema', schemaPath],
        {
          cwd: apiDir,
          env: { ...process.env },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication();
      await app.init();
      bookingsService = app.get(BookingsService);
      usersService = app.get(UsersService);
    });

    after(async () => {
      try {
        const userIds = [...created.users];
        const bookingIds = new Set(created.bookings);
        if (prisma && userIds.length) {
          const dbBookings = await prisma.booking.findMany({
            where: { customerId: { in: userIds } },
            select: { id: true },
          });
          for (const b of dbBookings) bookingIds.add(b.id);
        }
        if (prisma) {
          const resourceIds = [
            ...userIds,
            ...bookingIds,
            ...created.services,
          ];
          await prisma.auditEvent.deleteMany({
            where: {
              OR: [
                { actorId: { in: userIds } },
                { resourceId: { in: resourceIds } },
              ],
            },
          });
          if (bookingIds.size) {
            await prisma.payment.deleteMany({
              where: { bookingId: { in: [...bookingIds] } },
            });
            await prisma.booking.deleteMany({
              where: { id: { in: [...bookingIds] } },
            });
          }
          if (userIds.length) {
            await prisma.user.deleteMany({ where: { id: { in: userIds } } });
          }
          if (created.services.size) {
            await prisma.service.deleteMany({
              where: { id: { in: [...created.services] } },
            });
          }
        }
      } catch (error) {
        console.error('Phase 3 hardening cleanup error:', error?.message ?? error);
      } finally {
        if (app) await app.close();
        if (prisma) await prisma.$disconnect();
      }
    });

    it('1. assign revalidates therapist role after locking when a concurrent role change commits first', async () => {
      const [admin, therapist, customer] = await Promise.all([
        makeUser('ADMIN'),
        makeUser('FISIOTERAPIS'),
        makeUser('CUSTOMER'),
      ]);
      const service = await makeService();
      const booking = await makeConfirmedBooking(
        customer.id,
        service.id,
        '2034-01-01T08:00:00.000Z',
      );
      const actor = adminPrincipal(admin);

      const originalLockUser = bookingsService.lockUser.bind(bookingsService);
      const reachedLock = deferred();
      const releaseLock = deferred();
      let gated = false;
      bookingsService.lockUser = async (tx, id) => {
        if (id === therapist.id && !gated) {
          gated = true;
          reachedLock.resolve();
          await releaseLock.promise;
        }
        return originalLockUser(tx, id);
      };

      let assignPromise;
      try {
        assignPromise = bookingsService.assign(actor, booking.id, {
          therapistId: therapist.id,
          reason: 'race demote',
        });
        await reachedLock.promise;

        const changed = await usersService.changeRole(
          actor,
          therapist.id,
          'CUSTOMER',
        );
        assert.equal(changed.role, 'CUSTOMER');
        assert.equal(
          await prisma.auditEvent.count({
            where: {
              action: 'USER_ROLE_CHANGED',
              actorId: admin.id,
              resourceId: therapist.id,
            },
          }),
          1,
        );

        releaseLock.resolve();
        await assert.rejects(assignPromise, (err) => {
          assertHttpStatus(err, 400);
          assert.match(err.message, /Fisioterapis tidak valid/);
          return true;
        });
      } finally {
        releaseLock.resolve();
        delete bookingsService.lockUser;
      }

      const stored = await prisma.booking.findUnique({
        where: { id: booking.id },
      });
      assert.equal(stored.status, 'CONFIRMED');
      assert.equal(stored.therapistId, null);
      assert.equal(
        await prisma.assignment.count({ where: { bookingId: booking.id } }),
        0,
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_ASSIGNED',
            actorId: admin.id,
            resourceId: booking.id,
          },
        }),
        0,
      );
    });

    it('2. concurrent role change waits for assign lock and is rejected while an active assignment exists', async () => {
      const [admin, therapist, customer] = await Promise.all([
        makeUser('ADMIN'),
        makeUser('FISIOTERAPIS'),
        makeUser('CUSTOMER'),
      ]);
      const service = await makeService();
      const booking = await makeConfirmedBooking(
        customer.id,
        service.id,
        '2034-01-02T08:00:00.000Z',
      );
      const actor = adminPrincipal(admin);

      const originalAuditRecord = bookingsService.audit.record.bind(
        bookingsService.audit,
      );
      const originalUsersLockUser = usersService.lockUser.bind(usersService);
      const reachedAudit = deferred();
      const releaseAssign = deferred();
      const reachedRoleLock = deferred();
      let auditGated = false;
      let roleGated = false;

      bookingsService.audit.record = async (entry, client) => {
        if (entry.action === 'BOOKING_ASSIGNED' && !auditGated) {
          auditGated = true;
          reachedAudit.resolve();
          await releaseAssign.promise;
        }
        return originalAuditRecord(entry, client);
      };
      usersService.lockUser = async (tx, id) => {
        if (id === therapist.id && !roleGated) {
          roleGated = true;
          reachedRoleLock.resolve();
        }
        return originalUsersLockUser(tx, id);
      };

      try {
        const assignPromise = bookingsService.assign(actor, booking.id, {
          therapistId: therapist.id,
          reason: 'assign wins race',
        });
        await reachedAudit.promise;

        const roleOutcome = usersService
          .changeRole(actor, therapist.id, 'CUSTOMER')
          .then(
            (value) => ({ ok: true, value }),
            (error) => ({ ok: false, error }),
          );
        await reachedRoleLock.promise;
        releaseAssign.resolve();

        const assigned = await assignPromise;
        assert.equal(assigned.status, 'ASSIGNED');
        assert.equal(assigned.therapistId, therapist.id);

        const roleResult = await roleOutcome;
        assert.equal(roleResult.ok, false);
        assertHttpStatus(roleResult.error, 409);
        assert.match(roleResult.error.message, /penugasan aktif/);
      } finally {
        releaseAssign.resolve();
        delete bookingsService.audit.record;
        delete usersService.lockUser;
      }

      const stored = await prisma.booking.findUnique({
        where: { id: booking.id },
      });
      assert.equal(stored.status, 'ASSIGNED');
      assert.equal(stored.therapistId, therapist.id);
      const storedTherapist = await prisma.user.findUnique({
        where: { id: therapist.id },
      });
      assert.equal(storedTherapist.role, 'FISIOTERAPIS');
      const active = await prisma.assignment.findMany({
        where: { bookingId: booking.id, endedAt: null },
      });
      assert.equal(active.length, 1);
      assert.equal(active[0].therapistId, therapist.id);
      assert.equal(active[0].assignedById, admin.id);
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'BOOKING_ASSIGNED',
            actorId: admin.id,
            resourceId: booking.id,
          },
        }),
        1,
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'USER_ROLE_CHANGED',
            actorId: admin.id,
            resourceId: therapist.id,
          },
        }),
        0,
      );
    });

    it('3. active assignments block therapist suspension/role change until completion closes the assignment', async () => {
      const [admin, therapist, customer] = await Promise.all([
        makeUser('ADMIN'),
        makeUser('FISIOTERAPIS'),
        makeUser('CUSTOMER'),
      ]);
      const service = await makeService();
      const booking = await makeConfirmedBooking(
        customer.id,
        service.id,
        '2034-01-03T08:00:00.000Z',
      );
      const actor = adminPrincipal(admin);

      await bookingsService.assign(actor, booking.id, {
        therapistId: therapist.id,
        reason: 'lifecycle',
      });

      await assert.rejects(
        usersService.changeStatus(actor, therapist.id, 'SUSPENDED'),
        (err) => {
          assertHttpStatus(err, 409);
          assert.match(err.message, /penugasan aktif/);
          return true;
        },
      );
      assert.equal(
        (await prisma.user.findUnique({ where: { id: therapist.id } })).status,
        'ACTIVE',
      );

      const started = await bookingsService.updateStatus(actor, booking.id, {
        status: 'IN_PROGRESS',
      });
      assert.equal(started.status, 'IN_PROGRESS');
      const completed = await bookingsService.updateStatus(actor, booking.id, {
        status: 'COMPLETED',
      });
      assert.equal(completed.status, 'COMPLETED');

      const assignments = await prisma.assignment.findMany({
        where: { bookingId: booking.id },
      });
      assert.equal(assignments.length, 1);
      assert.ok(assignments[0].endedAt);
      assert.equal(assignments[0].endedReason, 'BOOKING_COMPLETED');

      const changed = await usersService.changeRole(
        actor,
        therapist.id,
        'CUSTOMER',
      );
      assert.equal(changed.role, 'CUSTOMER');
    });
  },
);
