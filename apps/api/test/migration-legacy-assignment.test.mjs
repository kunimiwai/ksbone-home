import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(apiDir, 'prisma', 'migrations');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');
const prismaCli = require.resolve('prisma/build/index.js');
const HARDENING_MIGRATION = '20261230120000_phase3_assignment_hardening';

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

function runMigrateDeploy(schemaFile, databaseUrl) {
  return execFileSync(
    process.execPath,
    [prismaCli, 'migrate', 'deploy', '--schema', schemaFile],
    {
      cwd: apiDir,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

describe(
  'Phase 3 hardening — legacy therapistId assignment migration',
  {
    skip:
      !isLocal &&
      'DATABASE_URL must point to local PostgreSQL (localhost/127.0.0.1/::1)',
  },
  () => {
    it('backfills legacy assignments without fabricating an actor and keeps the partial unique index consistent', async () => {
      const baseUrl = new URL(rawDbUrl);
      const schemaName = `p3_legacy_mig_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const publicUrl = new URL(baseUrl);
      publicUrl.searchParams.set('schema', 'public');
      const scopedUrl = new URL(baseUrl);
      scopedUrl.searchParams.set('schema', schemaName);

      const tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'ksbone-p3-migration-'),
      );
      const tempMigrations = path.join(tempDir, 'migrations');
      const tempSchema = path.join(tempDir, 'schema.prisma');

      const adminPrisma = new PrismaClient({
        datasourceUrl: publicUrl.toString(),
      });
      let schemaPrisma = null;
      let schemaCreated = false;

      try {
        fs.copyFileSync(schemaPath, tempSchema);
        fs.mkdirSync(tempMigrations, { recursive: true });
        fs.copyFileSync(
          path.join(migrationsDir, 'migration_lock.toml'),
          path.join(tempMigrations, 'migration_lock.toml'),
        );
        for (const entry of fs.readdirSync(migrationsDir, {
          withFileTypes: true,
        })) {
          if (!entry.isDirectory() || entry.name === HARDENING_MIGRATION) {
            continue;
          }
          fs.cpSync(
            path.join(migrationsDir, entry.name),
            path.join(tempMigrations, entry.name),
            { recursive: true },
          );
        }

        await adminPrisma.$executeRawUnsafe(
          `CREATE SCHEMA "${schemaName}"`,
        );
        schemaCreated = true;

        // Deploy only pre-hardening migrations into the isolated schema.
        runMigrateDeploy(tempSchema, scopedUrl.toString());
        schemaPrisma = new PrismaClient({
          datasourceUrl: scopedUrl.toString(),
        });

        const [admin, therapist, therapist2, customer] = await Promise.all([
          schemaPrisma.user.create({
            data: {
              email: `legacy-admin-${schemaName}@example.test`,
              fullName: 'SYNTHETIC Legacy Admin',
              passwordHash: 'synthetic-not-a-real-hash',
              role: 'ADMIN',
              status: 'ACTIVE',
            },
          }),
          schemaPrisma.user.create({
            data: {
              email: `legacy-therapist-${schemaName}@example.test`,
              fullName: 'SYNTHETIC Legacy Therapist',
              passwordHash: 'synthetic-not-a-real-hash',
              role: 'FISIOTERAPIS',
              status: 'ACTIVE',
            },
          }),
          schemaPrisma.user.create({
            data: {
              email: `legacy-therapist2-${schemaName}@example.test`,
              fullName: 'SYNTHETIC Legacy Therapist 2',
              passwordHash: 'synthetic-not-a-real-hash',
              role: 'FISIOTERAPIS',
              status: 'ACTIVE',
            },
          }),
          schemaPrisma.user.create({
            data: {
              email: `legacy-customer-${schemaName}@example.test`,
              fullName: 'SYNTHETIC Legacy Customer',
              passwordHash: 'synthetic-not-a-real-hash',
              role: 'CUSTOMER',
              status: 'ACTIVE',
            },
          }),
        ]);
        const service = await schemaPrisma.service.create({
          data: {
            name: 'SYNTHETIC Legacy Migration Service',
            description: 'Synthetic legacy migration fixture.',
            durationMinutes: 60,
            priceIdr: 0,
            active: true,
          },
        });
        const bookingData = (overrides) => ({
          customerId: customer.id,
          serviceId: service.id,
          scheduledAt: new Date('2035-01-01T08:00:00.000Z'),
          address: 'Jl. Sintetis Migrasi Legacy No. 1, Jakarta',
          priceSnapshotIdr: 0,
          ...overrides,
        });

        const activeLegacy = await schemaPrisma.booking.create({
          data: bookingData({
            status: 'ASSIGNED',
            therapistId: therapist.id,
          }),
        });
        const terminalLegacy = await schemaPrisma.booking.create({
          data: bookingData({
            status: 'COMPLETED',
            therapistId: therapist.id,
          }),
        });
        const existingAssignmentBooking = await schemaPrisma.booking.create({
          data: bookingData({
            status: 'IN_PROGRESS',
            therapistId: therapist2.id,
          }),
        });
        const existingAssignment = await schemaPrisma.assignment.create({
          data: {
            bookingId: existingAssignmentBooking.id,
            therapistId: therapist2.id,
            assignedById: admin.id,
            reason: 'EXISTING_PHASE3_ASSIGNMENT',
          },
        });
        const noTherapistLegacy = await schemaPrisma.booking.create({
          data: bookingData({ status: 'REQUESTED', therapistId: null }),
        });
        const terminalWithStaleActive = await schemaPrisma.booking.create({
          data: bookingData({
            status: 'COMPLETED',
            therapistId: therapist.id,
          }),
        });
        const staleActive = await schemaPrisma.assignment.create({
          data: {
            bookingId: terminalWithStaleActive.id,
            therapistId: therapist.id,
            assignedById: admin.id,
            reason: 'LEGACY_ACTIVE_ON_COMPLETED',
          },
        });

        // Apply only the hardening migration on top of legacy state.
        fs.cpSync(
          path.join(migrationsDir, HARDENING_MIGRATION),
          path.join(tempMigrations, HARDENING_MIGRATION),
          { recursive: true },
        );
        runMigrateDeploy(tempSchema, scopedUrl.toString());

        const migrations = await schemaPrisma.$queryRawUnsafe(
          'SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at',
        );
        const applied = migrations.find(
          (m) => m.migration_name === HARDENING_MIGRATION,
        );
        assert.ok(applied, 'hardening migration not recorded');
        assert.ok(applied.finished_at, 'hardening migration did not finish');
        assert.equal(applied.rolled_back_at, null);

        const nullableColumn = await schemaPrisma.$queryRawUnsafe(
          `SELECT is_nullable FROM information_schema.columns
           WHERE table_schema = $1 AND table_name = 'Assignment' AND column_name = 'assignedById'`,
          schemaName,
        );
        assert.equal(nullableColumn[0]?.is_nullable, 'YES');

        const activeRows = await schemaPrisma.assignment.findMany({
          where: { bookingId: activeLegacy.id },
        });
        assert.equal(activeRows.length, 1);
        assert.equal(activeRows[0].therapistId, therapist.id);
        assert.equal(activeRows[0].assignedById, null);
        assert.equal(activeRows[0].reason, 'MIGRATED_LEGACY_ASSIGNMENT');
        assert.equal(activeRows[0].endedAt, null);
        assert.equal(activeRows[0].endedReason, null);
        assert.equal(
          activeRows[0].assignedAt.getTime(),
          activeLegacy.createdAt.getTime(),
        );

        const terminalRows = await schemaPrisma.assignment.findMany({
          where: { bookingId: terminalLegacy.id },
        });
        assert.equal(terminalRows.length, 1);
        assert.equal(terminalRows[0].assignedById, null);
        assert.equal(terminalRows[0].reason, 'MIGRATED_LEGACY_ASSIGNMENT');
        assert.ok(terminalRows[0].endedAt);
        assert.equal(
          terminalRows[0].endedAt.getTime(),
          terminalLegacy.updatedAt.getTime(),
        );
        assert.equal(
          terminalRows[0].endedReason,
          'MIGRATED_LEGACY_TERMINAL_BOOKING',
        );

        const existingRows = await schemaPrisma.assignment.findMany({
          where: { bookingId: existingAssignmentBooking.id },
        });
        assert.equal(existingRows.length, 1);
        assert.equal(existingRows[0].id, existingAssignment.id);
        assert.equal(existingRows[0].assignedById, admin.id);
        assert.equal(existingRows[0].reason, 'EXISTING_PHASE3_ASSIGNMENT');
        assert.equal(existingRows[0].endedAt, null);

        assert.equal(
          await schemaPrisma.assignment.count({
            where: { bookingId: noTherapistLegacy.id },
          }),
          0,
        );

        const staleRows = await schemaPrisma.assignment.findMany({
          where: { bookingId: terminalWithStaleActive.id },
        });
        assert.equal(staleRows.length, 1);
        assert.equal(staleRows[0].id, staleActive.id);
        assert.ok(staleRows[0].endedAt);
        assert.equal(
          staleRows[0].endedReason,
          'MIGRATED_LEGACY_TERMINAL_BOOKING',
        );

        const indexRows = await schemaPrisma.$queryRawUnsafe(
          `SELECT indexdef FROM pg_indexes
           WHERE schemaname = $1 AND indexname = 'Assignment_active_booking_key'`,
          schemaName,
        );
        assert.equal(indexRows.length, 1, 'partial unique index missing');
        assert.match(indexRows[0].indexdef, /UNIQUE INDEX/i);
        assert.match(indexRows[0].indexdef, /endedAt/i);
        assert.match(indexRows[0].indexdef, /IS NULL/i);

        await assert.rejects(
          schemaPrisma.assignment.create({
            data: {
              bookingId: activeLegacy.id,
              therapistId: therapist2.id,
              assignedById: admin.id,
              reason: 'SHOULD_FAIL_PARTIAL_UNIQUE',
            },
          }),
          (err) => {
            assert.equal(err?.code, 'P2002');
            return true;
          },
        );
      } finally {
        if (schemaPrisma) {
          await schemaPrisma.$disconnect().catch(() => undefined);
        }
        if (schemaCreated) {
          await adminPrisma
            .$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
            .catch(() => undefined);
        }
        await adminPrisma.$disconnect().catch(() => undefined);
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });
  },
);
