import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');
const migrationsDir = path.join(apiDir, 'prisma', 'migrations');
const seedPath = path.join(apiDir, 'prisma', 'seed.mjs');
const prismaCli = require.resolve('prisma/build/index.js');

const rawDbUrl = process.env.DATABASE_URL;
const dbUrl = rawDbUrl ? new URL(rawDbUrl) : null;
const isLocalHost =
  dbUrl &&
  ['localhost', '127.0.0.1', '::1'].includes(
    dbUrl.hostname.replace(/^\[|\]$/g, ''),
  );
const runTests = Boolean(isLocalHost);

const created = {
  users: new Set(),
  services: new Set(),
  bookings: new Set(),
  sessions: new Set(),
  encounters: new Set(),
  payments: new Set(),
  audits: new Set(),
};

function runPrisma(args) {
  return execFileSync(process.execPath, [prismaCli, ...args], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: rawDbUrl },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function runSeed() {
  return execFileSync(process.execPath, [seedPath], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: rawDbUrl },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const prisma = runTests ? new PrismaClient() : null;

async function expectPrismaError(promise, codes) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(
    caught,
    `Expected Prisma error ${codes.join('/')} but operation succeeded`,
  );
  assert.ok(
    codes.includes(caught.code),
    `Expected error code ${codes.join('/')} but got ${caught.code}: ${caught.message}`,
  );
}

async function makeUser(overrides = {}) {
  const id = randomUUID();
  created.users.add(id);
  const suffix = id.replace(/-/g, '').slice(0, 12);
  return prisma.user.create({
    data: {
      id,
      email: `test-run-${suffix}@example.test`,
      fullName: `SYNTHETIC Test User ${suffix}`,
      passwordHash: 'synthetic-test-hash-not-for-login',
      role: 'CUSTOMER',
      status: 'ACTIVE',
      ...overrides,
    },
  });
}

async function makeService(overrides = {}) {
  const id = randomUUID();
  created.services.add(id);
  return prisma.service.create({
    data: {
      id,
      name: `SYNTHETIC Test Service ${id.slice(0, 8)}`,
      durationMinutes: 30,
      priceIdr: 0,
      ...overrides,
    },
  });
}

async function makeBooking(customerId, serviceId, overrides = {}) {
  const id = randomUUID();
  created.bookings.add(id);
  return prisma.booking.create({
    data: {
      id,
      customerId,
      serviceId,
      scheduledAt: new Date('2031-03-01T08:00:00.000Z'),
      address: 'Alamat uji integritas sintetis',
      priceSnapshotIdr: 0,
      ...overrides,
    },
  });
}

describe(
  'Phase 1 database migration and relational integrity',
  {
    skip:
      !runTests &&
      'DATABASE_URL must point to a local PostgreSQL instance (localhost/127.0.0.1)',
  },
  () => {
    before(() => {
      // Non-destructive, non-interactive: never uses migrate reset or db push.
      runPrisma(['migrate', 'deploy', '--schema', schemaPath]);
      runSeed();
    });

    after(async () => {
      const remaining = (set) => [...set];
      if (created.encounters.size) {
        await prisma.clinicalEncounter.deleteMany({
          where: { id: { in: remaining(created.encounters) } },
        });
      }
      if (created.payments.size) {
        await prisma.payment.deleteMany({
          where: { id: { in: remaining(created.payments) } },
        });
      }
      if (created.sessions.size) {
        await prisma.authSession.deleteMany({
          where: { id: { in: remaining(created.sessions) } },
        });
      }
      if (created.audits.size) {
        await prisma.auditEvent.deleteMany({
          where: { id: { in: remaining(created.audits) } },
        });
      }
      if (created.bookings.size) {
        await prisma.booking.deleteMany({
          where: { id: { in: remaining(created.bookings) } },
        });
      }
      if (created.services.size) {
        await prisma.service.deleteMany({
          where: { id: { in: remaining(created.services) } },
        });
      }
      if (created.users.size) {
        await prisma.user.deleteMany({
          where: { id: { in: remaining(created.users) } },
        });
      }
      await prisma.$disconnect();
    });

    it('applies migration history cleanly to an empty database and reports up to date', async () => {
      const rows = await prisma.$queryRawUnsafe(
        'SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"',
      );
      assert.ok(rows.length >= 1, 'expected at least one applied migration');
      for (const row of rows) {
        assert.ok(
          row.finished_at,
          `migration ${row.migration_name} did not finish`,
        );
        assert.equal(row.rolled_back_at, null);
      }
      const status = runPrisma(['migrate', 'status', '--schema', schemaPath]);
      assert.match(status, /up to date/i);

      // Re-deploying on an already-migrated database is a safe no-op (non-destructive).
      runPrisma(['migrate', 'deploy', '--schema', schemaPath]);
      const afterRows = await prisma.$queryRawUnsafe(
        'SELECT migration_name FROM "_prisma_migrations"',
      );
      assert.equal(afterRows.length, rows.length);
      assert.ok(migrationsDir.endsWith('migrations'));
    });

    it('creates all domain tables, expected unique/composite indexes, and FK delete rules', async () => {
      const tables = await prisma.$queryRawUnsafe(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
      );
      const tableNames = new Set(tables.map((t) => t.table_name));
      for (const name of [
        'User',
        'AuthSession',
        'Service',
        'Booking',
        'ClinicalEncounter',
        'Payment',
        'AuditEvent',
      ]) {
        assert.ok(tableNames.has(name), `missing table ${name}`);
      }

      const indexes = await prisma.$queryRawUnsafe(
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'",
      );
      const indexNames = new Set(indexes.map((i) => i.indexname));
      for (const expected of [
        'User_email_key',
        'User_phone_key',
        'AuthSession_tokenHash_key',
        'AuthSession_userId_revokedAt_idx',
        'Booking_customerId_scheduledAt_idx',
        'Booking_therapistId_scheduledAt_idx',
        'Booking_serviceId_idx',
        'ClinicalEncounter_bookingId_key',
        'Payment_bookingId_key',
        'Payment_providerReference_key',
        'AuditEvent_actorId_createdAt_idx',
        'AuditEvent_resourceType_resourceId_idx',
      ]) {
        assert.ok(indexNames.has(expected), `missing index ${expected}`);
      }

      const fks = await prisma.$queryRawUnsafe(
        `SELECT conname, confdeltype FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
      );
      const byName = Object.fromEntries(
        fks.map((f) => [f.conname, f.confdeltype]),
      );
      assert.equal(byName['AuthSession_userId_fkey'], 'c'); // CASCADE
      assert.equal(byName['AuditEvent_actorId_fkey'], 'n'); // SET NULL
      assert.equal(byName['Booking_therapistId_fkey'], 'n'); // SET NULL
      assert.equal(byName['Booking_customerId_fkey'], 'r'); // RESTRICT
      assert.equal(byName['Booking_serviceId_fkey'], 'r'); // RESTRICT
      assert.equal(byName['Payment_bookingId_fkey'], 'r'); // RESTRICT
      assert.equal(byName['ClinicalEncounter_bookingId_fkey'], 'r'); // RESTRICT
    });

    it('seed is idempotent and contains only synthetic local data', async () => {
      const countBefore = await prisma.user.count({
        where: { email: { endsWith: '@example.test' } },
      });
      runSeed();
      const countAfter = await prisma.user.count({
        where: { email: { endsWith: '@example.test' } },
      });
      assert.equal(countAfter, countBefore);

      const syntheticUsers = await prisma.user.findMany({
        where: {
          id: {
            in: [
              '10000000-0000-4000-8000-000000000001',
              '10000000-0000-4000-8000-000000000002',
              '10000000-0000-4000-8000-000000000003',
            ],
          },
        },
      });
      assert.equal(syntheticUsers.length, 3);
      for (const u of syntheticUsers) {
        assert.ok(
          u.email.endsWith('@example.test'),
          `non-synthetic email found: ${u.email}`,
        );
        assert.ok(u.fullName.startsWith('SYNTHETIC'));
      }

      const svc = await prisma.service.findUnique({
        where: { id: '20000000-0000-4000-8000-000000000001' },
      });
      assert.equal(svc.priceIdr, 0);
      const enc = await prisma.clinicalEncounter.findUnique({
        where: { id: '50000000-0000-4000-8000-000000000001' },
      });
      assert.match(enc.assessment, /SYNTHETIC/);
    });

    it('enforces unique constraints and allows multiple NULLs on nullable unique columns', async () => {
      const u1 = await makeUser();
      await makeUser({ phone: null });
      await makeUser({ phone: null });
      assert.ok(u1.email.endsWith('@example.test'));

      await expectPrismaError(
        prisma.user.create({
          data: {
            id: randomUUID(),
            email: u1.email,
            fullName: 'Duplicate email',
            passwordHash: 'x',
            role: 'CUSTOMER',
          },
        }),
        ['P2002'],
      );

      const svc = await makeService();
      const b1 = await makeBooking(u1.id, svc.id);
      const b2 = await makeBooking(u1.id, svc.id);

      const enc1 = await prisma.clinicalEncounter.create({
        data: {
          id: randomUUID(),
          bookingId: b1.id,
          assessment: 'SYNTHETIC',
          intervention: 'SYNTHETIC',
        },
      });
      created.encounters.add(enc1.id);
      await expectPrismaError(
        prisma.clinicalEncounter.create({
          data: {
            id: randomUUID(),
            bookingId: b1.id,
            assessment: 'SYNTHETIC',
            intervention: 'SYNTHETIC',
          },
        }),
        ['P2002'],
      );

      const p1 = await prisma.payment.create({
        data: {
          id: randomUUID(),
          bookingId: b1.id,
          amountIdr: 0,
          providerReference: null,
        },
      });
      created.payments.add(p1.id);
      const p2 = await prisma.payment.create({
        data: {
          id: randomUUID(),
          bookingId: b2.id,
          amountIdr: 0,
          providerReference: null,
        },
      });
      created.payments.add(p2.id);
      assert.equal(p2.providerReference, null);

      await expectPrismaError(
        prisma.payment.create({
          data: { id: randomUUID(), bookingId: b1.id, amountIdr: 0 },
        }),
        ['P2002'],
      );
    });

    it('enforces foreign key constraints and resolves relations', async () => {
      const svc = await makeService();
      const ghost = randomUUID();
      await expectPrismaError(
        prisma.booking.create({
          data: {
            id: randomUUID(),
            customerId: ghost,
            serviceId: svc.id,
            scheduledAt: new Date('2031-03-01T08:00:00.000Z'),
            address: 'SYNTHETIC',
            priceSnapshotIdr: 0,
          },
        }),
        ['P2003'],
      );

      const customer = await makeUser();
      await expectPrismaError(
        prisma.booking.create({
          data: {
            id: randomUUID(),
            customerId: customer.id,
            serviceId: ghost,
            scheduledAt: new Date('2031-03-01T08:00:00.000Z'),
            address: 'SYNTHETIC',
            priceSnapshotIdr: 0,
          },
        }),
        ['P2003'],
      );

      const therapist = await makeUser({ role: 'FISIOTERAPIS' });
      const booking = await makeBooking(customer.id, svc.id, {
        therapistId: therapist.id,
      });
      const loaded = await prisma.booking.findUnique({
        where: { id: booking.id },
        include: { customer: true, therapist: true, service: true },
      });
      assert.equal(loaded.customer.id, customer.id);
      assert.equal(loaded.therapist.id, therapist.id);
      assert.equal(loaded.service.id, svc.id);
      assert.equal(loaded.status, 'REQUESTED');
    });

    it('applies onDelete CASCADE for sessions and SET NULL for audit actor and booking therapist', async () => {
      const user = await makeUser();
      const customer = await makeUser();
      const session = await prisma.authSession.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          tokenHash: randomUUID(),
          expiresAt: new Date('2031-03-01T00:00:00.000Z'),
        },
      });
      created.sessions.add(session.id);

      const audit = await prisma.auditEvent.create({
        data: {
          id: randomUUID(),
          actorId: user.id,
          action: 'TEST_DELETE',
          resourceType: 'User',
          resourceId: user.id,
        },
      });
      created.audits.add(audit.id);

      const svc = await makeService();
      const therapist = await makeUser({ role: 'FISIOTERAPIS' });
      const booking = await makeBooking(customer.id, svc.id, {
        therapistId: therapist.id,
      });

      await prisma.user.delete({ where: { id: therapist.id } });
      const afterTherapistDelete = await prisma.booking.findUnique({
        where: { id: booking.id },
      });
      assert.equal(afterTherapistDelete.therapistId, null);

      await prisma.user.delete({ where: { id: user.id } });
      assert.equal(
        await prisma.authSession.findUnique({ where: { id: session.id } }),
        null,
      );
      const auditAfter = await prisma.auditEvent.findUnique({
        where: { id: audit.id },
      });
      assert.ok(auditAfter, 'audit event must be preserved');
      assert.equal(auditAfter.actorId, null);
    });

    it('prevents RESTRICT deletion of referenced customer, service, payment and encounter records', async () => {
      const customer = await makeUser();
      const svc = await makeService();
      const booking = await makeBooking(customer.id, svc.id);

      await expectPrismaError(
        prisma.user.delete({ where: { id: customer.id } }),
        ['P2003', 'P2014'],
      );
      await expectPrismaError(
        prisma.service.delete({ where: { id: svc.id } }),
        ['P2003', 'P2014'],
      );

      const payment = await prisma.payment.create({
        data: { id: randomUUID(), bookingId: booking.id, amountIdr: 0 },
      });
      created.payments.add(payment.id);
      await expectPrismaError(
        prisma.booking.delete({ where: { id: booking.id } }),
        ['P2003', 'P2014'],
      );
      await prisma.payment.delete({ where: { id: payment.id } });

      const encounter = await prisma.clinicalEncounter.create({
        data: {
          id: randomUUID(),
          bookingId: booking.id,
          assessment: 'SYNTHETIC',
          intervention: 'SYNTHETIC',
        },
      });
      created.encounters.add(encounter.id);
      await expectPrismaError(
        prisma.booking.delete({ where: { id: booking.id } }),
        ['P2003', 'P2014'],
      );
    });
  },
);
