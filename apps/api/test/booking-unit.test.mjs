import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const { AccessPolicy } = require('../dist/auth/policy.service.js');

function makeAuditStub() {
  return {
    records: [],
    async record(entry) {
      this.records.push(entry);
    },
  };
}

async function assertForbidden(promise) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, 'expected ForbiddenException');
  const status =
    typeof caught.getStatus === 'function' ? caught.getStatus() : caught.status;
  assert.equal(status, 403);
}

describe('Phase 3 unit — service catalog and assignment policy', () => {
  it('service read/manage policy enforces role scope and includeInactive restriction', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);

    for (const role of ['CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'SUPERADMIN']) {
      await policy.assertServiceRead({ id: `${role}-1`, role });
      await policy.assertServiceRead({ id: `${role}-1`, role }, { includeInactive: false });
    }
    for (const role of ['FAT', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertServiceRead({ id: `${role}-1`, role }),
      );
    }
    for (const role of ['CUSTOMER', 'FISIOTERAPIS']) {
      await assertForbidden(
        policy.assertServiceRead(
          { id: `${role}-1`, role },
          { includeInactive: true, serviceId: 'svc-1' },
        ),
      );
    }
    for (const role of ['ADMIN', 'SUPERADMIN']) {
      await policy.assertServiceManage({ id: `${role}-1`, role }, 'svc-1');
      await policy.assertServiceRead(
        { id: `${role}-1`, role },
        { includeInactive: true },
      );
    }
    for (const role of ['CUSTOMER', 'FISIOTERAPIS', 'FAT', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertServiceManage({ id: `${role}-1`, role }, 'svc-1'),
      );
    }
    assert.equal(audit.records.length, 8);
    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });

  it('therapist directory and booking assignment are ADMIN/SUPERADMIN only', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const booking = { id: 'b1' };

    for (const role of ['ADMIN', 'SUPERADMIN']) {
      await policy.assertTherapistDirectoryRead({ id: `${role}-1`, role });
      await policy.assertBookingAssign({ id: `${role}-1`, role }, booking);
    }
    for (const role of [
      'CUSTOMER',
      'FISIOTERAPIS',
      'FAT',
      'MANAGEMENT',
    ]) {
      await assertForbidden(
        policy.assertTherapistDirectoryRead({ id: `${role}-1`, role }),
      );
      await assertForbidden(
        policy.assertBookingAssign({ id: `${role}-1`, role }, booking),
      );
    }
    assert.equal(audit.records.length, 8);
    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });

  it('reschedule policy checks owner, reschedulable status and role scope', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const base = { id: 'b1', customerId: 'c1', status: 'REQUESTED' };

    await policy.assertBookingReschedule({ id: 'c1', role: 'CUSTOMER' }, base);
    for (const status of ['REQUESTED', 'CONFIRMED', 'ASSIGNED']) {
      await policy.assertBookingReschedule(
        { id: 'c1', role: 'CUSTOMER' },
        { ...base, status },
      );
    }
    await policy.assertBookingReschedule(
      { id: 'a1', role: 'ADMIN' },
      { ...base, status: 'ASSIGNED', customerId: 'someone-else' },
    );
    await policy.assertBookingReschedule(
      { id: 'sa1', role: 'SUPERADMIN' },
      base,
    );

    await assertForbidden(
      policy.assertBookingReschedule({ id: 'c2', role: 'CUSTOMER' }, base),
    );
    for (const status of ['IN_PROGRESS', 'COMPLETED', 'CANCELLED']) {
      const before = audit.records.length;
      await assertForbidden(
        policy.assertBookingReschedule(
          { id: 'c1', role: 'CUSTOMER' },
          { ...base, status },
        ),
      );
      assert.ok(
        audit.records
          .slice(before)
          .some((r) => r.metadata?.reason === 'INVALID_BOOKING_STATUS'),
      );
    }
    for (const role of ['FISIOTERAPIS', 'FAT', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertBookingReschedule({ id: 'c1', role }, base),
      );
    }
    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });

  it('status transition policy enforces role, assignment and transition map', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);

    const admin = { id: 'a1', role: 'ADMIN' };
    const superadmin = { id: 'sa1', role: 'SUPERADMIN' };
    const therapist = { id: 't1', role: 'FISIOTERAPIS' };

    await policy.assertBookingStatusUpdate(
      admin,
      { id: 'b1', therapistId: null, status: 'REQUESTED' },
      'CONFIRMED',
    );
    await policy.assertBookingStatusUpdate(
      admin,
      { id: 'b1', therapistId: 't1', status: 'ASSIGNED' },
      'IN_PROGRESS',
    );
    await policy.assertBookingStatusUpdate(
      superadmin,
      { id: 'b1', therapistId: 't1', status: 'IN_PROGRESS' },
      'COMPLETED',
    );
    await policy.assertBookingStatusUpdate(
      therapist,
      { id: 'b1', therapistId: 't1', status: 'ASSIGNED' },
      'IN_PROGRESS',
    );
    await policy.assertBookingStatusUpdate(
      therapist,
      { id: 'b1', therapistId: 't1', status: 'IN_PROGRESS' },
      'COMPLETED',
    );

    const deniedTransitions = [
      [admin, { id: 'b1', therapistId: null, status: 'REQUESTED' }, 'IN_PROGRESS'],
      [admin, { id: 'b1', therapistId: null, status: 'CONFIRMED' }, 'ASSIGNED'],
      [admin, { id: 'b1', therapistId: 't1', status: 'IN_PROGRESS' }, 'ASSIGNED'],
      [admin, { id: 'b1', therapistId: 't1', status: 'COMPLETED' }, 'COMPLETED'],
      [therapist, { id: 'b1', therapistId: 't1', status: 'CONFIRMED' }, 'IN_PROGRESS'],
      [therapist, { id: 'b1', therapistId: 't1', status: 'ASSIGNED' }, 'COMPLETED'],
    ];
    for (const [actor, booking, target] of deniedTransitions) {
      const before = audit.records.length;
      await assertForbidden(
        policy.assertBookingStatusUpdate(actor, booking, target),
      );
      assert.ok(
        audit.records
          .slice(before)
          .some((r) => r.metadata?.reason === 'INVALID_STATUS_TRANSITION'),
      );
    }

    const beforeUnassigned = audit.records.length;
    await assertForbidden(
      policy.assertBookingStatusUpdate(
        therapist,
        { id: 'b1', therapistId: 't2', status: 'ASSIGNED' },
        'IN_PROGRESS',
      ),
    );
    assert.ok(
      audit.records
        .slice(beforeUnassigned)
        .some((r) => r.metadata?.reason === 'NOT_ASSIGNED_THERAPIST'),
    );

    for (const role of ['CUSTOMER', 'FAT', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertBookingStatusUpdate(
          { id: `${role}-1`, role },
          { id: 'b1', therapistId: 't1', status: 'ASSIGNED' },
          'IN_PROGRESS',
        ),
      );
    }
    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });
});
