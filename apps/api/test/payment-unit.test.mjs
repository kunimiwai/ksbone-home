import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const { validate } = require('class-validator');
const { plainToInstance } = require('class-transformer');
const { AccessPolicy } = require('../dist/auth/policy.service.js');
const { AuditService } = require('../dist/auth/audit.service.js');
const {
  DisabledPaymentGateway,
} = require('../dist/payments/payment-gateway.js');
const {
  CreatePaymentMethodDto,
  CreateRefundDto,
  SubmitPaymentDto,
  UpdateFinancePolicyDto,
} = require('../dist/payments/payments.dto.js');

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
  return caught;
}

async function assertStatus(promise, status, messagePattern) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `expected error status ${status}`);
  const actual =
    typeof caught.getStatus === 'function' ? caught.getStatus() : caught.status;
  assert.equal(actual, status);
  if (messagePattern) {
    assert.match(caught.message, messagePattern);
  }
  return caught;
}

async function validationErrors(cls, payload) {
  const instance = plainToInstance(cls, payload);
  return validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

describe('Phase 5 unit — payment policy, gateway readiness and validation', () => {
  it('1. payment creation/read/submission policies enforce ownership and least privilege', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const booking = { id: 'b1', customerId: 'c1' };
    const payment = { id: 'p1', booking: { id: 'b1', customerId: 'c1' } };
    const operationalPayment = {
      id: 'p2',
      booking: { id: 'b2' },
    };

    await policy.assertPaymentCreate({ id: 'c1', role: 'CUSTOMER' }, booking);
    await assertForbidden(
      policy.assertPaymentCreate({ id: 'c2', role: 'CUSTOMER' }, booking),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_BOOKING_OWNER');
    for (const role of ['ADMIN', 'SUPERADMIN', 'FAT', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertPaymentCreate({ id: `${role}-1`, role }, booking),
      );
      assert.equal(audit.records.at(-1).metadata.reason, 'ROLE_NOT_ALLOWED');
    }

    for (const role of ['CUSTOMER', 'FAT', 'ADMIN', 'SUPERADMIN']) {
      await policy.assertPaymentList({ id: `${role}-1`, role });
      await policy.assertPaymentList({ id: `${role}-1`, role }, false);
    }
    await policy.assertPaymentList({ id: 'c1', role: 'CUSTOMER' }, true);
    await policy.assertPaymentList({ id: 'f1', role: 'FAT' }, true);
    for (const role of ['ADMIN', 'SUPERADMIN']) {
      await assertForbidden(
        policy.assertPaymentList({ id: `${role}-1`, role }, true),
      );
      assert.equal(audit.records.at(-1).metadata.reason, 'FILTER_NOT_ALLOWED');
    }
    for (const role of ['FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(policy.assertPaymentList({ id: `${role}-1`, role }));
    }

    await policy.assertPaymentRead({ id: 'c1', role: 'CUSTOMER' }, payment);
    await assertForbidden(
      policy.assertPaymentRead({ id: 'c2', role: 'CUSTOMER' }, payment),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_PAYMENT_OWNER');
    for (const role of ['FAT', 'ADMIN', 'SUPERADMIN']) {
      await policy.assertPaymentRead({ id: `${role}-1`, role }, payment);
      await policy.assertPaymentRead(
        { id: `${role}-1`, role },
        operationalPayment,
      );
    }
    for (const role of ['FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertPaymentRead({ id: `${role}-1`, role }, payment),
      );
    }

    await policy.assertPaymentSubmissionCreate(
      { id: 'c1', role: 'CUSTOMER' },
      payment,
    );
    await assertForbidden(
      policy.assertPaymentSubmissionCreate(
        { id: 'c2', role: 'CUSTOMER' },
        payment,
      ),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_PAYMENT_OWNER');
    for (const role of ['FAT', 'ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertPaymentSubmissionCreate(
          { id: `${role}-1`, role },
          payment,
        ),
      );
    }

    await policy.assertSubmissionReview({ id: 'f1', role: 'FAT' }, 's1');
    for (const role of ['CUSTOMER', 'ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertSubmissionReview({ id: `${role}-1`, role }, 's1'),
      );
    }

    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });

  it('2. methods, refunds, reporting and finance policy permissions are default-deny', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const payment = { id: 'p1', booking: { id: 'b1', customerId: 'c1' } };
    const refund = {
      id: 'r1',
      requestedById: 'f1',
      payment: { booking: { customerId: 'c1' } },
    };

    for (const role of ['CUSTOMER', 'FAT', 'ADMIN', 'SUPERADMIN']) {
      await policy.assertPaymentMethodRead({ id: `${role}-1`, role });
    }
    for (const role of ['FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertPaymentMethodRead({ id: `${role}-1`, role }),
      );
    }
    await policy.assertPaymentMethodManage({ id: 'f1', role: 'FAT' }, 'm1');
    for (const role of ['CUSTOMER', 'ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertPaymentMethodManage({ id: `${role}-1`, role }, 'm1'),
      );
    }

    await policy.assertRefundCreate({ id: 'f1', role: 'FAT' }, payment);
    await policy.assertRefundCreate({ id: 'c1', role: 'CUSTOMER' }, payment);
    await assertForbidden(
      policy.assertRefundCreate({ id: 'c2', role: 'CUSTOMER' }, payment),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_PAYMENT_OWNER');
    for (const role of ['ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertRefundCreate({ id: `${role}-1`, role }, payment),
      );
    }

    await policy.assertRefundList({ id: 'f1', role: 'FAT' });
    await policy.assertRefundList({ id: 'c1', role: 'CUSTOMER' });
    for (const role of ['ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(policy.assertRefundList({ id: `${role}-1`, role }));
    }

    await policy.assertRefundRead({ id: 'f1', role: 'FAT' }, refund);
    await policy.assertRefundRead({ id: 'c1', role: 'CUSTOMER' }, refund);
    await assertForbidden(
      policy.assertRefundRead({ id: 'c2', role: 'CUSTOMER' }, refund),
    );
    assert.equal(audit.records.at(-1).metadata.reason, 'NOT_PAYMENT_OWNER');
    for (const role of ['ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertRefundRead({ id: `${role}-1`, role }, refund),
      );
    }

    // Approval matrix must be configured and requester cannot self-approve.
    await assertForbidden(
      policy.assertRefundApprover({ id: 'f1', role: 'FAT' }, refund, []),
    );
    assert.equal(
      audit.records.at(-1).metadata.reason,
      'REFUND_APPROVAL_NOT_CONFIGURED',
    );
    await assertForbidden(
      policy.assertRefundApprover({ id: 'f1', role: 'FAT' }, refund, ['ADMIN']),
    );
    assert.equal(
      audit.records.at(-1).metadata.reason,
      'REFUND_APPROVER_NOT_ALLOWED',
    );
    await assertForbidden(
      policy.assertRefundApprover({ id: 'f1', role: 'FAT' }, refund, ['FAT']),
    );
    assert.equal(
      audit.records.at(-1).metadata.reason,
      'SELF_APPROVAL_NOT_ALLOWED',
    );
    await policy.assertRefundApprover(
      { id: 'f2', role: 'FAT' },
      refund,
      ['FAT'],
    );
    await policy.assertRefundApprover(
      { id: 'a1', role: 'ADMIN' },
      refund,
      ['ADMIN'],
    );
    for (const role of ['CUSTOMER', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertRefundApprover({ id: `${role}-1`, role }, refund, [role]),
      );
      assert.equal(audit.records.at(-1).metadata.reason, 'ROLE_NOT_ALLOWED');
    }

    await policy.assertRefundProcessor({ id: 'f1', role: 'FAT' }, 'r1');
    for (const role of ['CUSTOMER', 'ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertRefundProcessor({ id: `${role}-1`, role }, 'r1'),
      );
    }

    for (const role of ['FAT', 'MANAGEMENT']) {
      await policy.assertPaymentReportRead({ id: `${role}-1`, role });
    }
    for (const role of ['CUSTOMER', 'ADMIN', 'SUPERADMIN', 'FISIOTERAPIS']) {
      await assertForbidden(
        policy.assertPaymentReportRead({ id: `${role}-1`, role }),
      );
    }

    await policy.assertFinancePolicyManage({ id: 'f1', role: 'FAT' }, 'read');
    await policy.assertFinancePolicyManage({ id: 'f1', role: 'FAT' }, 'write');
    for (const role of ['CUSTOMER', 'ADMIN', 'SUPERADMIN', 'FISIOTERAPIS', 'MANAGEMENT']) {
      await assertForbidden(
        policy.assertFinancePolicyManage({ id: `${role}-1`, role }, 'read'),
      );
      await assertForbidden(
        policy.assertFinancePolicyManage({ id: `${role}-1`, role }, 'write'),
      );
      assert.equal(
        audit.records.at(-1).metadata.reason,
        'FINANCE_POLICY_WRITE_NOT_ALLOWED',
      );
    }

    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });

  it('3. AuditService redacts financial/PII keys recursively and keeps safe codes', async () => {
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
    await audit.record({
      actorId: 'u1',
      action: 'TEST_PAYMENT_AUDIT',
      resourceType: 'Payment',
      resourceId: 'p1',
      metadata: {
        paymentId: 'p1',
        submissionId: 's1',
        refundId: 'r1',
        fromStatus: 'PENDING',
        toStatus: 'VERIFIED',
        reason: 'PAYMENT_VERIFIED',
        hasReason: true,
        evidenceProvided: false,
        count: 2,
        reference: 'SECRET_REFERENCE',
        providerReference: 'SECRET_PROVIDER',
        proofReference: 'SECRET_PROOF',
        receiptUrl: 'SECRET_RECEIPT',
        payoutReference: 'SECRET_PAYOUT',
        bankAccount: 'SECRET_BANK',
        accountNumber: 'SECRET_ACCOUNT',
        cardNumber: 'SECRET_CARD',
        amountIdr: 999999,
        rejectionReason: 'SECRET_REJECTION',
        refundReason: 'SECRET_REFUND_REASON',
        nested: {
          safe: 'keep',
          proofReference: 'NESTED_SECRET_PROOF',
          items: [{ reference: 'NESTED_SECRET_REF', status: 'OK' }],
        },
      },
    });

    assert.equal(writes.length, 1);
    const stored = writes[0].data.metadata;
    assert.equal(stored.paymentId, 'p1');
    assert.equal(stored.submissionId, 's1');
    assert.equal(stored.refundId, 'r1');
    assert.equal(stored.fromStatus, 'PENDING');
    assert.equal(stored.toStatus, 'VERIFIED');
    assert.equal(stored.reason, 'PAYMENT_VERIFIED');
    assert.equal(stored.hasReason, true);
    assert.equal(stored.evidenceProvided, false);
    assert.equal(stored.count, 2);
    assert.equal(stored.nested.safe, 'keep');
    assert.equal(stored.nested.items[0].status, 'OK');
    const serialized = JSON.stringify(stored);
    for (const sentinel of [
      'SECRET_REFERENCE',
      'SECRET_PROVIDER',
      'SECRET_PROOF',
      'SECRET_RECEIPT',
      'SECRET_PAYOUT',
      'SECRET_BANK',
      'SECRET_ACCOUNT',
      'SECRET_CARD',
      '999999',
      'SECRET_REJECTION',
      'SECRET_REFUND_REASON',
      'NESTED_SECRET_PROOF',
      'NESTED_SECRET_REF',
    ]) {
      assert.equal(
        serialized.includes(sentinel),
        false,
        `audit metadata leaked ${sentinel}`,
      );
    }
  });

  it('4. disabled payment gateway fails closed with 503 and never accepts callbacks', async () => {
    const gateway = new DisabledPaymentGateway();
    assert.equal(gateway.provider, 'disabled');
    await assertStatus(
      gateway.createCharge({
        paymentId: 'p1',
        amountIdr: 1000,
        currency: 'IDR',
        idempotencyKey: 'test-key',
      }),
      503,
      /belum dikonfigurasi/i,
    );
    await assertStatus(
      gateway.verifyWebhook({
        rawBody: '{}',
        headers: { 'x-signature': 'synthetic' },
      }),
      503,
      /belum dikonfigurasi/i,
    );
  });

  it('5. DTO validation rejects client-owned amounts, bad references, bad refunds and invalid policy roles', async () => {
    const validSubmit = await validationErrors(SubmitPaymentDto, {
      methodId: '00000000-0000-4000-8000-000000000001',
      reference: 'REF-123',
      proofReference: 'PROOF-123',
    });
    assert.equal(validSubmit.length, 0);

    const tamperedSubmit = await validationErrors(SubmitPaymentDto, {
      methodId: '00000000-0000-4000-8000-000000000001',
      reference: 'REF-123',
      amountIdr: 1,
      status: 'VERIFIED',
    });
    assert.ok(tamperedSubmit.length >= 2);

    const shortReference = await validationErrors(SubmitPaymentDto, {
      methodId: '00000000-0000-4000-8000-000000000001',
      reference: 'AB',
    });
    assert.ok(shortReference.length >= 1);

    const badRefund = await validationErrors(CreateRefundDto, {
      amountIdr: 0,
    });
    assert.ok(badRefund.length >= 1);
    const goodRefund = await validationErrors(CreateRefundDto, {
      amountIdr: 50000,
      reason: 'Sintetis',
    });
    assert.equal(goodRefund.length, 0);

    const badPolicyRole = await validationErrors(UpdateFinancePolicyDto, {
      refundApproverRoles: ['MANAGEMENT'],
    });
    assert.ok(badPolicyRole.length >= 1);
    const duplicatePolicyRole = await validationErrors(UpdateFinancePolicyDto, {
      refundApproverRoles: ['FAT', 'FAT'],
    });
    assert.ok(duplicatePolicyRole.length >= 1);
    const goodPolicyRoles = await validationErrors(UpdateFinancePolicyDto, {
      refundApproverRoles: ['FAT', 'ADMIN'],
    });
    assert.equal(goodPolicyRoles.length, 0);

    const badMethodCode = await validationErrors(CreatePaymentMethodDto, {
      code: 'bank transfer',
      name: 'Transfer sintetis',
      instructions: 'Instruksi sintetis',
    });
    assert.ok(badMethodCode.length >= 1);
    const goodMethod = await validationErrors(CreatePaymentMethodDto, {
      code: 'SYNTHETIC_BANK',
      name: 'Transfer sintetis',
      instructions: 'Instruksi sintetis',
      requiresProof: true,
      sortOrder: 1,
    });
    assert.equal(goodMethod.length, 0);
  });
});
