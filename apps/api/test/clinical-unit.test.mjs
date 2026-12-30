import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const { AccessPolicy } = require('../dist/auth/policy.service.js');
const { AuditService } = require('../dist/auth/audit.service.js');

function makeAuditStub() {
  return {
    records: [],
    async record(entry) {
      this.records.push(entry);
    },
  };
}

async function assertForbidden(promise, expectedReason) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, 'expected ForbiddenException');
  const status = typeof caught.getStatus === 'function' ? caught.getStatus() : caught.status;
  assert.equal(status, 403);
  return caught;
}

describe('Phase 4 unit — clinical encounter policy and audit redaction', () => {
  it('1. encounter create policy enforces therapist assignment', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const booking = { id: 'b1', therapistId: 't-assigned' };

    for (const role of ['CUSTOMER', 'ADMIN', 'SUPERADMIN', 'FAT', 'MANAGEMENT']) {
      const before = audit.records.length;
      await assertForbidden(
        policy.assertEncounterCreate({ id: `${role}-1`, role }, booking),
      );
      assert.equal(audit.records.at(-1).action, 'ACCESS_DENIED');
      assert.equal(audit.records.at(-1).resourceType, 'ClinicalEncounter');
      assert.equal(audit.records.at(-1).metadata.reason, 'ROLE_NOT_ALLOWED');
      assert.equal(audit.records.length, before + 1);
    }

    const beforeMismatch = audit.records.length;
    await assertForbidden(
      policy.assertEncounterCreate({ id: 't-other', role: 'FISIOTERAPIS' }, booking),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_ASSIGNED_THERAPIST');
    assert.equal(audit.records.length, beforeMismatch + 1);

    // no therapist on booking
    await assertForbidden(
      policy.assertEncounterCreate({ id: 't-assigned', role: 'FISIOTERAPIS' }, { id: 'b2', therapistId: null }),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_ASSIGNED_THERAPIST');

    await policy.assertEncounterCreate({ id: 't-assigned', role: 'FISIOTERAPIS' }, booking);
    const denyCount = audit.records.filter((r) => r.action === 'ACCESS_DENIED').length;
    assert.equal(denyCount, 7); // 5 roles + 2 therapist mismatch cases
  });

  it('2. read/write ownership enforces responsible therapist and encounter status', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const encounter = {
      id: 'enc-1',
      therapistId: 't1',
      status: 'IN_PROGRESS',
      booking: { id: 'b1', customerId: 'c1', therapistId: 't1' },
    };

    // wrong therapist by encounter.therapistId
    await assertForbidden(
      policy.assertEncounterTherapist({ id: 't2', role: 'FISIOTERAPIS' }, encounter),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_RESPONSIBLE_THERAPIST');

    // wrong therapist by booking.therapistId mismatch
    await assertForbidden(
      policy.assertEncounterTherapist(
        { id: 't1', role: 'FISIOTERAPIS' },
        { ...encounter, booking: { ...encounter.booking, therapistId: 't2' } },
      ),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_RESPONSIBLE_THERAPIST');

    // non-therapist role denied
    await assertForbidden(
      policy.assertEncounterTherapist({ id: 'admin-1', role: 'ADMIN' }, encounter),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'ROLE_NOT_ALLOWED');

    // responsible therapist allowed
    await policy.assertEncounterTherapist({ id: 't1', role: 'FISIOTERAPIS' }, encounter);

    // content write: cancelled blocked
    await assertForbidden(
      policy.assertEncounterContentWrite(
        { id: 't1', role: 'FISIOTERAPIS' },
        { ...encounter, status: 'CANCELLED' },
      ),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'ENCOUNTER_CANCELLED');

    // content write allowed for IN_PROGRESS and COMPLETED
    await policy.assertEncounterContentWrite(
      { id: 't1', role: 'FISIOTERAPIS' },
      { ...encounter, status: 'IN_PROGRESS' },
    );
    await policy.assertEncounterContentWrite(
      { id: 't1', role: 'FISIOTERAPIS' },
      { ...encounter, status: 'COMPLETED' },
    );

    // status update: only IN_PROGRESS -> COMPLETED/CANCELLED allowed
    await policy.assertEncounterStatusUpdate(
      { id: 't1', role: 'FISIOTERAPIS' },
      { ...encounter, status: 'IN_PROGRESS' },
      'COMPLETED',
    );
    await policy.assertEncounterStatusUpdate(
      { id: 't1', role: 'FISIOTERAPIS' },
      { ...encounter, status: 'IN_PROGRESS' },
      'CANCELLED',
    );

    // non-IN_PROGRESS denied
    for (const status of ['COMPLETED', 'CANCELLED']) {
      await assertForbidden(
        policy.assertEncounterStatusUpdate(
          { id: 't1', role: 'FISIOTERAPIS' },
          { ...encounter, status },
          'COMPLETED',
        ),
      );
      assert.equal(audit.records.at(-1).metadata.reason, 'INVALID_ENCOUNTER_STATUS');
    }

    // invalid transition target (defensive branch)
    await assertForbidden(
      policy.assertEncounterStatusUpdate(
        { id: 't1', role: 'FISIOTERAPIS' },
        { ...encounter, status: 'IN_PROGRESS' },
        'IN_PROGRESS',
      ),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'INVALID_ENCOUNTER_TRANSITION');

    // wrong therapist cannot update status
    await assertForbidden(
      policy.assertEncounterStatusUpdate(
        { id: 't2', role: 'FISIOTERAPIS' },
        { ...encounter, status: 'IN_PROGRESS' },
        'COMPLETED',
      ),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_RESPONSIBLE_THERAPIST');
  });

  it('3. operational read is ADMIN/SUPERADMIN only; customer progress is CUSTOMER only', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);

    for (const role of ['ADMIN', 'SUPERADMIN']) {
      await policy.assertEncounterOperationalRead({ id: `${role}-1`, role }, 'enc-1');
    }
    for (const role of ['CUSTOMER', 'FISIOTERAPIS', 'FAT', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertEncounterOperationalRead({ id: `${role}-1`, role }, 'enc-1'),
      );
      assert.equal(audit.records.at(-1).resourceType, 'ClinicalEncounter');
      assert.equal(audit.records.at(-1).metadata.reason, 'ROLE_NOT_ALLOWED');
    }

    await policy.assertCustomerProgressRead({ id: 'c1', role: 'CUSTOMER' });
    for (const role of ['FISIOTERAPIS', 'ADMIN', 'SUPERADMIN', 'FAT', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertCustomerProgressRead({ id: `${role}-1`, role }),
      );
      assert.equal(audit.records.at(-1).resourceType, 'ClinicalProgress');
      assert.equal(audit.records.at(-1).metadata.reason, 'ROLE_NOT_ALLOWED');
    }
  });

  it('4. AuditService sanitizer strips clinical/PII keys recursively and preserves safe operational fields', async () => {
    const writes = [];
    const fakeDb = {
      auditEvent: {
        create: async (args) => {
          writes.push(args);
          return { id: 'a1' };
        },
      },
    };
    const audit = new AuditService(fakeDb);

    const metadata = {
      version: 2,
      fromStatus: 'IN_PROGRESS',
      toStatus: 'COMPLETED',
      hasReason: true,
      hasPlan: false,
      scope: 'CLINICAL',
      count: 1,
      releasedVersion: 3,
      bookingId: 'b1',
      encounterId: 'e1',
      fieldCount: 4,
      // clinical content that must be stripped
      chiefComplaint: 'SECRET_COMPLAINT',
      relevantHistory: 'SECRET_HISTORY',
      examinationFindings: 'SECRET_FINDINGS',
      rehabilitationGoals: 'SECRET_GOALS',
      planAndInterventions: 'SECRET_PLAN',
      outcomeEvaluation: 'SECRET_OUTCOME',
      sessionSummary: 'SECRET_SUMMARY',
      followUp: 'SECRET_FOLLOWUP',
      follow_up: 'SECRET_FOLLOWUP2',
      diagnosis: 'SECRET_DIAGNOSIS',
      clinicalNotes: 'SECRET_CLINICAL',
      assessment: { nested: 'SECRET_ASSESSMENT' },
      progress: 'SECRET_PROGRESS',
      // PII / sensitive
      address: 'SECRET_ADDRESS',
      notes: 'SECRET_NOTES',
      token: 'SECRET_TOKEN',
      nested: {
        sessionSummary: 'NESTED_SECRET',
        safe: 'keep-me',
        deep: [{ followUp: 'DEEP_SECRET', reason: 'ROLE_NOT_ALLOWED', status: 'OK' }],
      },
    };

    await audit.record({
      actorId: 'u1',
      action: 'TEST_EVENT',
      resourceType: 'ClinicalEncounter',
      resourceId: 'e1',
      metadata,
    });

    assert.equal(writes.length, 1);
    const stored = writes[0].data.metadata;
    // preserved
    assert.equal(stored.version, 2);
    assert.equal(stored.fromStatus, 'IN_PROGRESS');
    assert.equal(stored.toStatus, 'COMPLETED');
    assert.equal(stored.hasReason, true);
    assert.equal(stored.hasPlan, false);
    assert.equal(stored.scope, 'CLINICAL');
    assert.equal(stored.count, 1);
    assert.equal(stored.releasedVersion, 3);
    assert.equal(stored.bookingId, 'b1');
    assert.equal(stored.encounterId, 'e1');
    assert.equal(stored.fieldCount, 4);
    assert.equal(stored.nested.safe, 'keep-me');
    assert.equal(stored.nested.deep[0].reason, 'ROLE_NOT_ALLOWED');
    assert.equal(stored.nested.deep[0].status, 'OK');

    const serialized = JSON.stringify(stored);
    const forbidden = [
      'SECRET_COMPLAINT', 'SECRET_HISTORY', 'SECRET_FINDINGS', 'SECRET_GOALS',
      'SECRET_PLAN', 'SECRET_OUTCOME', 'SECRET_SUMMARY', 'SECRET_FOLLOWUP',
      'SECRET_FOLLOWUP2', 'SECRET_DIAGNOSIS', 'SECRET_CLINICAL', 'SECRET_ASSESSMENT',
      'SECRET_PROGRESS', 'SECRET_ADDRESS', 'SECRET_NOTES', 'SECRET_TOKEN',
      'NESTED_SECRET', 'DEEP_SECRET',
    ];
    for (const token of forbidden) {
      assert.equal(serialized.includes(token), false, `metadata leaked ${token}`);
    }
    // sensitive keys absent
    const keys = JSON.stringify(Object.keys(flattenKeys(stored)).sort());
    assert.equal(/chiefComplaint|relevantHistory|examinationFindings|rehabilitationGoals|planAndInterventions|outcomeEvaluation|sessionSummary|followUp|diagnosis|clinicalNotes|assessment|progress|address|notes|token/.test(keys), false, keys);
  });
});

function flattenKeys(obj, out = []) {
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    out.push(k);
    if (v && typeof v === 'object') flattenKeys(v, out);
  }
  return out;
}
