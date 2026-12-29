import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const argon2 = require('argon2');
const { AuthService } = require('../dist/auth/auth.service.js');
const { RolesGuard } = require('../dist/auth/roles.guard.js');
const { ROLES_KEY } = require('../dist/auth/roles.decorator.js');
const { IS_PUBLIC_KEY } = require('../dist/auth/public.decorator.js');
const { AccessPolicy } = require('../dist/auth/policy.service.js');
const { AuditService } = require('../dist/auth/audit.service.js');

const ALL_ROLES = [
  'CUSTOMER',
  'FISIOTERAPIS',
  'ADMIN',
  'FAT',
  'MANAGEMENT',
  'SUPERADMIN',
];

function makeAuditStub() {
  return {
    records: [],
    async record(entry) {
      this.records.push(entry);
    },
  };
}

function makeCtx(req = {}, handler = function handler() {}) {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({}),
    }),
    getHandler: () => handler,
    getClass: () => class {},
  };
}

function makeReflector({ roles, isPublic = false } = {}) {
  return {
    getAllAndOverride(key) {
      if (key === ROLES_KEY) return roles;
      if (key === IS_PUBLIC_KEY) return isPublic;
      return undefined;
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
  assert.ok(caught, 'Expected ForbiddenException (403) but call succeeded');
  const status =
    typeof caught.getStatus === 'function'
      ? caught.getStatus()
      : (caught.status ?? caught.statusCode);
  assert.equal(
    status,
    403,
    `Expected status 403, got ${status}: ${caught.message}`,
  );
  return caught;
}

describe('Phase 2 unit — password hashing', () => {
  it('AuthService.hashPassword produces verifiable Argon2id hashes', async () => {
    const password = 'TestPassword!23456';
    const hash = await AuthService.hashPassword(password);
    assert.equal(typeof hash, 'string');
    assert.ok(
      hash.startsWith('$argon2id$'),
      `unexpected hash prefix: ${hash.slice(0, 16)}`,
    );
    assert.notEqual(hash, password);
    assert.ok(!(await argon2.verify(hash, 'WrongPassword!999')));
    assert.equal(await argon2.verify(hash, password), true);

    const hash2 = await AuthService.hashPassword(password);
    assert.notEqual(hash, hash2, 'salted hashes of same password must differ');
  });
});

describe('Phase 2 unit — RolesGuard', () => {
  it('allows @Public() routes even without req.user', async () => {
    const audit = makeAuditStub();
    const guard = new RolesGuard(
      makeReflector({ roles: undefined, isPublic: true }),
      audit,
    );
    assert.equal(await guard.canActivate(makeCtx({})), true);
    assert.equal(audit.records.length, 0);
  });

  it('denies protected routes missing @Roles metadata with MISSING_ROLE_POLICY audit', async () => {
    const audit = makeAuditStub();
    const guard = new RolesGuard(makeReflector({ roles: undefined }), audit);
    const req = {
      user: { id: 'u1', role: 'ADMIN', sessionId: 's1' },
      path: '/api/bookings',
      url: '/api/bookings?x=1',
    };
    await assertForbidden(guard.canActivate(makeCtx(req)));
    assert.equal(audit.records.length, 1);
    assert.equal(audit.records[0].action, 'ACCESS_DENIED');
    assert.equal(audit.records[0].actorId, 'u1');
    assert.equal(audit.records[0].metadata.reason, 'MISSING_ROLE_POLICY');
  });

  it('denies protected routes without req.user context (NO_USER_CONTEXT)', async () => {
    const audit = makeAuditStub();
    const guard = new RolesGuard(makeReflector({ roles: ['CUSTOMER'] }), audit);
    await assertForbidden(
      guard.canActivate(makeCtx({ path: '/api/bookings' })),
    );
    assert.equal(audit.records.length, 1);
    assert.equal(audit.records[0].action, 'ACCESS_DENIED');
    assert.equal(audit.records[0].actorId, null);
    assert.equal(audit.records[0].metadata.reason, 'NO_USER_CONTEXT');
  });

  it('denies role mismatch with ROLE_MISMATCH audit', async () => {
    const audit = makeAuditStub();
    const guard = new RolesGuard(makeReflector({ roles: ['CUSTOMER'] }), audit);
    const req = {
      user: { id: 'u-fat', role: 'FAT', sessionId: 's-fat' },
      path: '/api/bookings',
      url: '/api/bookings?foo=bar',
    };
    await assertForbidden(guard.canActivate(makeCtx(req)));
    assert.equal(audit.records.length, 1);
    assert.equal(audit.records[0].action, 'ACCESS_DENIED');
    assert.equal(audit.records[0].actorId, 'u-fat');
    assert.equal(audit.records[0].metadata.reason, 'ROLE_MISMATCH');
    if (audit.records[0].metadata.path) {
      assert.equal(audit.records[0].metadata.path.includes('?'), false);
    }
  });

  for (const role of ALL_ROLES) {
    it(`allows ${role} when listed in @Roles and denies when excluded`, async () => {
      const otherRole = role === 'CUSTOMER' ? 'ADMIN' : 'CUSTOMER';
      const allowAudit = makeAuditStub();
      const allowGuard = new RolesGuard(
        makeReflector({ roles: [role] }),
        allowAudit,
      );
      const req = {
        user: { id: `u-${role}`, role, sessionId: 's' },
        path: '/api/x',
      };
      assert.equal(await allowGuard.canActivate(makeCtx(req)), true);
      assert.equal(allowAudit.records.length, 0);

      const denyAudit = makeAuditStub();
      const denyGuard = new RolesGuard(
        makeReflector({ roles: [otherRole] }),
        denyAudit,
      );
      await assertForbidden(denyGuard.canActivate(makeCtx(req)));
      assert.equal(denyAudit.records[0]?.action, 'ACCESS_DENIED');
      assert.equal(denyAudit.records[0]?.metadata.reason, 'ROLE_MISMATCH');
    });
  }
});

describe('Phase 2 unit — AccessPolicy object-level authorization', () => {
  it('assertOwnership allows owner and denies non-owner with audit', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    await policy.assertOwnership(
      { id: 'u1', role: 'CUSTOMER' },
      'u1',
      'User',
      'u1',
    );
    assert.equal(audit.records.length, 0);

    await assertForbidden(
      policy.assertOwnership(
        { id: 'u2', role: 'CUSTOMER' },
        'u1',
        'User',
        'u1',
      ),
    );
    assert.equal(audit.records.length, 1);
    assert.equal(audit.records[0].action, 'ACCESS_DENIED');
  });

  it('assertBookingRead enforces customer ownership, therapist assignment and role scope', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const booking = {
      id: 'b1',
      customerId: 'c1',
      therapistId: 't1',
      status: 'ASSIGNED',
    };

    await policy.assertBookingRead({ id: 'c1', role: 'CUSTOMER' }, booking);
    await policy.assertBookingRead({ id: 't1', role: 'FISIOTERAPIS' }, booking);
    await policy.assertBookingRead({ id: 'a1', role: 'ADMIN' }, booking);
    await policy.assertBookingRead({ id: 'sa1', role: 'SUPERADMIN' }, booking);

    await assertForbidden(
      policy.assertBookingRead({ id: 'c2', role: 'CUSTOMER' }, booking),
    );
    await assertForbidden(
      policy.assertBookingRead({ id: 't2', role: 'FISIOTERAPIS' }, booking),
    );
    await assertForbidden(
      policy.assertBookingRead(
        { id: 't9', role: 'FISIOTERAPIS' },
        { ...booking, therapistId: null },
      ),
    );
    await assertForbidden(
      policy.assertBookingRead({ id: 'f1', role: 'FAT' }, booking),
    );
    await assertForbidden(
      policy.assertBookingRead({ id: 'm1', role: 'MANAGEMENT' }, booking),
    );
    assert.equal(audit.records.length, 5);
    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });

  it('assertBookingCancel enforces owner/cancellable status and admin-only override', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);
    const requested = {
      id: 'b1',
      customerId: 'c1',
      therapistId: 't1',
      status: 'REQUESTED',
    };

    await policy.assertBookingCancel({ id: 'c1', role: 'CUSTOMER' }, requested);
    await policy.assertBookingCancel(
      { id: 'c1', role: 'CUSTOMER' },
      { ...requested, status: 'CONFIRMED' },
    );
    await policy.assertBookingCancel(
      { id: 'c1', role: 'CUSTOMER' },
      { ...requested, status: 'ASSIGNED' },
    );
    await policy.assertBookingCancel({ id: 'a1', role: 'ADMIN' }, requested);
    await policy.assertBookingCancel(
      { id: 'sa1', role: 'SUPERADMIN' },
      requested,
    );

    await assertForbidden(
      policy.assertBookingCancel({ id: 'c2', role: 'CUSTOMER' }, requested),
    );
    await assertForbidden(
      policy.assertBookingCancel({ id: 't1', role: 'FISIOTERAPIS' }, requested),
    );

    const beforeCompleted = audit.records.length;
    await assertForbidden(
      policy.assertBookingCancel(
        { id: 'c1', role: 'CUSTOMER' },
        { ...requested, status: 'COMPLETED' },
      ),
    );
    const completedAudit = audit.records.slice(beforeCompleted);
    assert.ok(completedAudit.length >= 1);
    assert.ok(
      completedAudit.some(
        (r) => r.metadata?.reason === 'INVALID_BOOKING_STATUS',
      ),
      'expected INVALID_BOOKING_STATUS audit reason for COMPLETED booking',
    );
  });

  it('assertUserAdminAccess blocks non-admins, self-changes and privilege escalation', async () => {
    const audit = makeAuditStub();
    const policy = new AccessPolicy(audit);

    await assertForbidden(
      policy.assertUserAdminAccess(
        { id: 'cust', role: 'CUSTOMER' },
        { id: 'target', role: 'CUSTOMER', status: 'ACTIVE' },
        'role',
        'FISIOTERAPIS',
      ),
    );

    const beforeSelfRole = audit.records.length;
    await assertForbidden(
      policy.assertUserAdminAccess(
        { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
        { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
        'role',
        'SUPERADMIN',
      ),
    );
    assert.ok(
      audit.records
        .slice(beforeSelfRole)
        .some((r) => r.metadata?.reason === 'SELF_ROLE_CHANGE'),
    );

    const beforeSelfStatus = audit.records.length;
    await assertForbidden(
      policy.assertUserAdminAccess(
        { id: 'sa', role: 'SUPERADMIN', status: 'ACTIVE' },
        { id: 'sa', role: 'SUPERADMIN', status: 'ACTIVE' },
        'status',
      ),
    );
    assert.ok(
      audit.records
        .slice(beforeSelfStatus)
        .some((r) => r.metadata?.reason === 'SELF_STATUS_CHANGE'),
    );

    await assertForbidden(
      policy.assertUserAdminAccess(
        { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
        { id: 'target', role: 'CUSTOMER', status: 'ACTIVE' },
        'role',
        'SUPERADMIN',
      ),
    );
    await assertForbidden(
      policy.assertUserAdminAccess(
        { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
        { id: 'target-sa', role: 'SUPERADMIN', status: 'ACTIVE' },
        'role',
        'FAT',
      ),
    );
    await assertForbidden(
      policy.assertUserAdminAccess(
        { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
        { id: 'target-sa', role: 'SUPERADMIN', status: 'ACTIVE' },
        'status',
      ),
    );

    // Permitted positive cases
    await policy.assertUserAdminAccess(
      { id: 'sa', role: 'SUPERADMIN', status: 'ACTIVE' },
      { id: 'target', role: 'CUSTOMER', status: 'ACTIVE' },
      'role',
      'SUPERADMIN',
    );
    await policy.assertUserAdminAccess(
      { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
      { id: 'target', role: 'CUSTOMER', status: 'ACTIVE' },
      'role',
      'FISIOTERAPIS',
    );
    await policy.assertUserAdminAccess(
      { id: 'adm', role: 'ADMIN', status: 'ACTIVE' },
      { id: 'target', role: 'CUSTOMER', status: 'ACTIVE' },
      'status',
    );

    assert.ok(audit.records.every((r) => r.action === 'ACCESS_DENIED'));
  });
});

describe('Phase 2 unit — AuditService metadata sanitizer', () => {
  it('strips credential/token/hash-like keys recursively and preserves safe fields', async () => {
    let captured = null;
    const stubDb = {
      auditEvent: {
        create: async ({ data }) => {
          captured = data;
          return data;
        },
      },
    };
    const audit = new AuditService(stubDb);
    await audit.record({
      actorId: 'x',
      action: 'TEST',
      resourceType: 'Test',
      metadata: {
        password: 'secret',
        refreshToken: 'raw',
        access_token: 'tok',
        authorization: 'Bearer abc',
        cookie: 'session=1',
        clientSecret: 'shhh',
        nested: { tokenHash: 'abc', ok: 1 },
      },
    });
    assert.ok(
      captured,
      'AuditService.record must persist via db.auditEvent.create',
    );
    const meta = captured.metadata;
    const serialized = JSON.stringify(meta);
    assert.ok(!serialized.includes('secret'), 'password value leaked');
    assert.ok(!serialized.includes('tok'), 'token value leaked');
    assert.ok(!serialized.includes('shhh'), 'secret value leaked');
    assert.ok(!serialized.includes('"tokenHash"'), 'tokenHash key leaked');

    const walk = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        assert.ok(
          !/pass|token|secret|authorization|cookie|hash/i.test(k),
          `forbidden metadata key survived: ${k}`,
        );
        walk(v);
      }
    };
    walk(meta);
    assert.equal(meta.nested.ok, 1, 'safe nested field must be preserved');
  });
});
