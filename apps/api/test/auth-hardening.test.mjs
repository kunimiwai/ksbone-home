import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';

// Must be set BEFORE requiring anything from dist/ so ConfigModule ignores .env files.
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ??=
  'test_only_jwt_secret_0123456789abcdef0123456789abcdef';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const { Test } = require('@nestjs/testing');
const { JwtService } = require('@nestjs/jwt');
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

const { AppModule } = require('../dist/app.module.js');
const { configureApp } = require('../dist/app.configure.js');
const { AuthService } = require('../dist/auth/auth.service.js');
const { AuditService } = require('../dist/auth/audit.service.js');
const { AccessPolicy } = require('../dist/auth/policy.service.js');
const { UsersService } = require('../dist/users/users.service.js');
const { PrismaService } = require('../dist/prisma/prisma.service.js');

const PASSWORD = 'TestPassword!23456';
const GENERIC_SESSION_MSG = 'Sesi tidak valid atau kedaluwarsa';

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
  sessions: new Set(),
};

let app = null;
let baseUrl = '';
let authService = null;
let policy = null;
let auditService = null;
let appPrisma = null;

const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');

function decodeJwt(token) {
  return JSON.parse(
    Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
  );
}

async function api(route, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

async function makeUser({ role = 'CUSTOMER', status = 'ACTIVE' } = {}) {
  const email = `p21-${randomUUID()}@example.test`;
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: {
      email,
      fullName: `SYNTHETIC P2.1 ${role}`,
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
    { userAgent: 'ksbone-p2.1-hardening' },
  );
  const claims = decodeJwt(res.accessToken);
  created.sessions.add(claims.sid);
  return res;
}

async function activeSessionRows(userId) {
  return prisma.authSession.findMany({
    where: { userId, revokedAt: null },
  });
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

// Wraps real interactive transactions so specific delegates fail on demand while
// every other query runs as real SQL inside the real PostgreSQL transaction.
function makeFaultDb(realDb, fault, stats) {
  const delegateProxy = (delegate, kind) =>
    new Proxy(delegate, {
      get(d, method) {
        if (kind === 'user' && method === 'update') {
          return async (args) => {
            const r = await d.update(args);
            stats.userUpdates += 1;
            return r;
          };
        }
        if (kind === 'authSession' && method === 'updateMany') {
          return async (args) => {
            stats.revokeCalls += 1;
            if (fault === 'revoke') {
              throw new Error('INJECTED_REVOKE_FAILURE');
            }
            const r = await d.updateMany(args);
            stats.revokeCounts.push(r.count);
            return r;
          };
        }
        const v = Reflect.get(d, method, d);
        return typeof v === 'function' ? v.bind(d) : v;
      },
    });

  return new Proxy(realDb, {
    get(target, prop) {
      if (prop === '$transaction') {
        return (cb, opts) =>
          target.$transaction(
            (tx) =>
              cb(
                new Proxy(tx, {
                  get(txTarget, txProp) {
                    const val = Reflect.get(txTarget, txProp, txTarget);
                    if (txProp === 'user' || txProp === 'authSession') {
                      return delegateProxy(val, txProp);
                    }
                    return typeof val === 'function' ? val.bind(txTarget) : val;
                  },
                }),
              ),
            opts,
          );
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

describe(
  'Phase 2.1 security hardening (real DB transactions & refresh failures)',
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
      configureApp(app);
      await app.init();
      await app.listen(0, '127.0.0.1');
      baseUrl = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;

      authService = app.get(AuthService);
      policy = app.get(AccessPolicy);
      auditService = app.get(AuditService);
      appPrisma = app.get(PrismaService);
    });

    after(async () => {
      try {
        const userIds = [...created.users];
        if (prisma && userIds.length) {
          const dbSessions = await prisma.authSession.findMany({
            where: { userId: { in: userIds } },
            select: { id: true },
          });
          const resourceIds = [
            ...new Set([
              ...userIds,
              ...created.sessions,
              ...dbSessions.map((s) => s.id),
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
          await prisma.authSession.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.user.deleteMany({
            where: { id: { in: userIds } },
          });
        }
      } catch (error) {
        console.error('P2.1 cleanup error:', error?.message ?? error);
      } finally {
        if (app) await app.close();
        if (prisma) await prisma.$disconnect();
      }
    });

    it('1. changeRole atomically updates role, revokes all target sessions, writes accurate audit, and blocks old tokens', async () => {
      const target = await makeUser({ role: 'CUSTOMER' });
      const admin = await makeUser({ role: 'ADMIN' });
      const t1 = await loginDirect(target);
      const t2 = await loginDirect(target);
      const at = await loginDirect(admin);

      const res = await api(`/users/${target.id}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'FISIOTERAPIS' },
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.role, 'FISIOTERAPIS');
      assert.equal('passwordHash' in res.body, false);

      const dbUser = await prisma.user.findUnique({
        where: { id: target.id },
      });
      assert.equal(dbUser.role, 'FISIOTERAPIS');
      assert.equal((await activeSessionRows(target.id)).length, 0);
      assert.equal((await activeSessionRows(admin.id)).length, 1);

      const audits = await prisma.auditEvent.findMany({
        where: {
          action: 'USER_ROLE_CHANGED',
          actorId: admin.id,
          resourceId: target.id,
        },
      });
      assert.equal(audits.length, 1, 'expected exactly one role-change audit');
      assert.deepEqual(audits[0].metadata, {
        fromRole: 'CUSTOMER',
        toRole: 'FISIOTERAPIS',
      });

      for (const old of [t1, t2]) {
        const me = await api('/auth/me', { token: old.accessToken });
        assert.equal(me.status, 401);
        await assert.rejects(authService.refresh(old.refreshToken), (err) => {
          assertHttpStatus(err, 401);
          assert.equal(err.message, GENERIC_SESSION_MSG);
          return true;
        });
      }
      assert.equal(
        (await api('/auth/me', { token: at.accessToken })).status,
        200,
      );
    });

    it('2. changeStatus revokes sessions atomically iff new status is not ACTIVE and records accurate audit', async () => {
      const target = await makeUser({ role: 'CUSTOMER', status: 'ACTIVE' });
      const admin = await makeUser({ role: 'ADMIN' });
      await loginDirect(target);
      await loginDirect(target);
      const at = await loginDirect(admin);

      const suspend = await api(`/users/${target.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'SUSPENDED' },
      });
      assert.equal(suspend.status, 200, JSON.stringify(suspend.body));
      assert.equal(suspend.body.status, 'SUSPENDED');
      assert.equal((await activeSessionRows(target.id)).length, 0);

      // Non-ACTIVE -> ACTIVE does not revoke pre-existing active sessions.
      const rawSession = await prisma.authSession.create({
        data: {
          userId: target.id,
          tokenHash: sha256Hex(randomBytes(32).toString('base64url')),
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      const activate = await api(`/users/${target.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'ACTIVE' },
      });
      assert.equal(activate.status, 200);
      assert.equal(activate.body.status, 'ACTIVE');
      assert.equal(
        (
          await prisma.authSession.findUnique({
            where: { id: rawSession.id },
          })
        ).revokedAt,
        null,
        'status ACTIVE change must not revoke sessions',
      );

      // ACTIVE -> ACTIVE also must not revoke sessions.
      const keepActive = await api(`/users/${target.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'ACTIVE' },
      });
      assert.equal(keepActive.status, 200);
      assert.equal(
        (await activeSessionRows(target.id)).length,
        1,
        'ACTIVE -> ACTIVE must keep sessions active',
      );

      const audits = await prisma.auditEvent.findMany({
        where: {
          action: 'USER_STATUS_CHANGED',
          actorId: admin.id,
          resourceId: target.id,
        },
        orderBy: { createdAt: 'asc' },
      });
      assert.equal(audits.length, 3);
      assert.deepEqual(
        audits.map((a) => a.metadata),
        [
          { fromStatus: 'ACTIVE', toStatus: 'SUSPENDED' },
          { fromStatus: 'SUSPENDED', toStatus: 'ACTIVE' },
          { fromStatus: 'ACTIVE', toStatus: 'ACTIVE' },
        ],
      );
    });

    it('3. changeRole rolls back role update, session revocations, and audit when revoke or audit fails mid-transaction', async () => {
      const admin = await makeUser({ role: 'ADMIN' });
      const adminPrincipal = { id: admin.id, role: 'ADMIN', sessionId: 'na' };

      // A. Revocation write fails AFTER user.update already succeeded inside tx.
      const targetA = await makeUser({ role: 'CUSTOMER' });
      await loginDirect(targetA);
      await loginDirect(targetA);
      const statsA = { userUpdates: 0, revokeCalls: 0, revokeCounts: [] };
      const svcA = new UsersService(
        makeFaultDb(appPrisma, 'revoke', statsA),
        policy,
        auditService,
      );

      await assert.rejects(
        svcA.changeRole(adminPrincipal, targetA.id, 'FISIOTERAPIS'),
        /INJECTED_REVOKE_FAILURE/,
      );
      assert.equal(
        statsA.userUpdates,
        1,
        'user.update must have executed inside tx before revoke failure',
      );
      assert.equal(statsA.revokeCalls, 1);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: targetA.id } })).role,
        'CUSTOMER',
        'role update must be rolled back',
      );
      assert.equal((await activeSessionRows(targetA.id)).length, 2);
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'USER_ROLE_CHANGED',
            actorId: admin.id,
            resourceId: targetA.id,
          },
        }),
        0,
        'no audit event may survive a rolled-back role change',
      );

      // B. Audit write fails AFTER both user.update and authSession revoke succeeded inside tx.
      const targetB = await makeUser({ role: 'CUSTOMER' });
      await loginDirect(targetB);
      await loginDirect(targetB);
      const statsB = {
        userUpdates: 0,
        revokeCalls: 0,
        revokeCounts: [],
        auditCalls: 0,
        auditHadTx: false,
      };
      const failingAudit = {
        record: async (entry, client) => {
          statsB.auditCalls += 1;
          statsB.auditHadTx = Boolean(client);
          if (entry.action === 'USER_ROLE_CHANGED') {
            throw new Error('INJECTED_TX_AUDIT_FAILURE');
          }
          return auditService.record(entry, client);
        },
      };
      const svcB = new UsersService(
        makeFaultDb(appPrisma, 'none', statsB),
        policy,
        failingAudit,
      );

      await assert.rejects(
        svcB.changeRole(adminPrincipal, targetB.id, 'FISIOTERAPIS'),
        /INJECTED_TX_AUDIT_FAILURE/,
      );
      assert.equal(statsB.userUpdates, 1, 'user.update ran inside tx');
      assert.deepEqual(
        statsB.revokeCounts,
        [2],
        'both sessions were actually revoked inside tx before audit failed',
      );
      assert.equal(statsB.auditCalls, 1);
      assert.equal(
        statsB.auditHadTx,
        true,
        'audit.record must be given the transactional client',
      );

      assert.equal(
        (await prisma.user.findUnique({ where: { id: targetB.id } })).role,
        'CUSTOMER',
        'role update must roll back on audit failure',
      );
      assert.equal(
        (await activeSessionRows(targetB.id)).length,
        2,
        'session revocations must roll back on audit failure',
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'USER_ROLE_CHANGED',
            actorId: admin.id,
            resourceId: targetB.id,
          },
        }),
        0,
      );
    });

    it('4. changeStatus rolls back status update, session revocations, and audit on transaction failure', async () => {
      const admin = await makeUser({ role: 'ADMIN' });
      const adminPrincipal = { id: admin.id, role: 'ADMIN', sessionId: 'na' };

      const targetA = await makeUser({ status: 'ACTIVE' });
      await loginDirect(targetA);
      await loginDirect(targetA);
      const statsA = { userUpdates: 0, revokeCalls: 0, revokeCounts: [] };
      const svcA = new UsersService(
        makeFaultDb(appPrisma, 'revoke', statsA),
        policy,
        auditService,
      );

      await assert.rejects(
        svcA.changeStatus(adminPrincipal, targetA.id, 'SUSPENDED'),
        /INJECTED_REVOKE_FAILURE/,
      );
      assert.equal(statsA.userUpdates, 1);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: targetA.id } })).status,
        'ACTIVE',
      );
      assert.equal((await activeSessionRows(targetA.id)).length, 2);

      const targetB = await makeUser({ status: 'ACTIVE' });
      await loginDirect(targetB);
      await loginDirect(targetB);
      const statsB = {
        userUpdates: 0,
        revokeCalls: 0,
        revokeCounts: [],
        auditCalls: 0,
        auditHadTx: false,
      };
      const failingAudit = {
        record: async (entry, client) => {
          statsB.auditCalls += 1;
          statsB.auditHadTx = Boolean(client);
          if (entry.action === 'USER_STATUS_CHANGED') {
            throw new Error('INJECTED_STATUS_AUDIT_FAILURE');
          }
          return auditService.record(entry, client);
        },
      };
      const svcB = new UsersService(
        makeFaultDb(appPrisma, 'none', statsB),
        policy,
        failingAudit,
      );

      await assert.rejects(
        svcB.changeStatus(adminPrincipal, targetB.id, 'SUSPENDED'),
        /INJECTED_STATUS_AUDIT_FAILURE/,
      );
      assert.equal(statsB.userUpdates, 1);
      assert.deepEqual(statsB.revokeCounts, [2]);
      assert.equal(statsB.auditHadTx, true);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: targetB.id } })).status,
        'ACTIVE',
        'status update must roll back on audit failure',
      );
      assert.equal(
        (await activeSessionRows(targetB.id)).length,
        2,
        'status-change session revocations must roll back',
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: {
            action: 'USER_STATUS_CHANGED',
            actorId: admin.id,
            resourceId: targetB.id,
          },
        }),
        0,
      );
    });

    it('5. old access token never gains new privilege after role change and forged JWT role claim is ignored', async () => {
      const target = await makeUser({ role: 'ADMIN' });
      const other = await makeUser({ role: 'CUSTOMER' });
      const superadmin = await makeUser({ role: 'SUPERADMIN' });
      const oldAdminLogin = await loginDirect(target);
      const saLogin = await loginDirect(superadmin);
      assert.equal(decodeJwt(oldAdminLogin.accessToken).role, 'ADMIN');

      // Before demotion: token carries DB role ADMIN -> passes RolesGuard (404 target not found).
      const probeBefore = await api(`/users/${randomUUID()}/role`, {
        method: 'PATCH',
        token: oldAdminLogin.accessToken,
        body: { role: 'FISIOTERAPIS' },
      });
      assert.equal(probeBefore.status, 404);

      // Demote ADMIN -> CUSTOMER by SUPERADMIN.
      const demote = await api(`/users/${target.id}/role`, {
        method: 'PATCH',
        token: saLogin.accessToken,
        body: { role: 'CUSTOMER' },
      });
      assert.equal(demote.status, 200, JSON.stringify(demote.body));

      // Same old access token (still containing role: 'ADMIN' claim and before exp):
      // rejected 401 because its session was revoked in the same transaction.
      const probeAfter = await api(`/users/${randomUUID()}/role`, {
        method: 'PATCH',
        token: oldAdminLogin.accessToken,
        body: { role: 'FISIOTERAPIS' },
      });
      assert.equal(probeAfter.status, 401);
      assert.equal(probeAfter.body.message, GENERIC_SESSION_MSG);

      // Fresh token reflects DB role CUSTOMER -> RolesGuard denies admin route with 403.
      const fresh = await loginDirect(target);
      assert.equal(decodeJwt(fresh.accessToken).role, 'CUSTOMER');
      const probeFresh = await api(`/users/${other.id}/role`, {
        method: 'PATCH',
        token: fresh.accessToken,
        body: { role: 'ADMIN' },
      });
      assert.equal(probeFresh.status, 403);

      // Even with a valid-signature JWT whose `role` claim is SUPERADMIN and live session sid,
      // AuthGuard sets req.user.role from DB (CUSTOMER) -> 403.
      const jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });
      const forgedRoleToken = await jwt.signAsync(
        {
          sub: target.id,
          sid: decodeJwt(fresh.accessToken).sid,
          role: 'SUPERADMIN',
          jti: randomUUID(),
        },
        {
          issuer: 'ksbone-home',
          audience: 'ksbone-clients',
          expiresIn: 900,
        },
      );
      const forged = await api(`/users/${other.id}/role`, {
        method: 'PATCH',
        token: forgedRoleToken,
        body: { role: 'ADMIN' },
      });
      assert.equal(forged.status, 403, JSON.stringify(forged.body));
      assert.equal(
        (await prisma.user.findUnique({ where: { id: other.id } })).role,
        'CUSTOMER',
      );
    });

    it('6. refresh when access token signing fails commits no partial rotation and stores no raw token', async () => {
      const user = await makeUser();
      const t1 = await loginDirect(user);
      const sid = decodeJwt(t1.accessToken).sid;
      const beforeRow = await prisma.authSession.findUnique({
        where: { id: sid },
      });

      authService.signAccess = async () => {
        throw new Error('INJECTED_SIGN_FAILURE');
      };
      try {
        await assert.rejects(
          authService.refresh(t1.refreshToken),
          /INJECTED_SIGN_FAILURE/,
        );
      } finally {
        delete authService.signAccess;
      }

      const midRow = await prisma.authSession.findUnique({
        where: { id: sid },
      });
      assert.equal(midRow.tokenHash, beforeRow.tokenHash);
      assert.equal(midRow.tokenHash, sha256Hex(t1.refreshToken));
      assert.equal(midRow.previousTokenHash, null);
      assert.equal(midRow.revokedAt, null);
      assert.equal(midRow.lastUsedAt.getTime(), beforeRow.lastUsedAt.getTime());
      assert.equal(JSON.stringify(midRow).includes(t1.refreshToken), false);
      assert.equal(
        await prisma.auditEvent.count({
          where: { action: 'AUTH_TOKEN_REFRESH', resourceId: sid },
        }),
        0,
        'failed signing must not write AUTH_TOKEN_REFRESH audit',
      );

      // Rotation never committed, so the still-current refresh token rotates cleanly once fault clears.
      const ok = await authService.refresh(t1.refreshToken);
      assert.ok(ok.accessToken);
      assert.ok(ok.refreshToken !== t1.refreshToken);
      const afterRow = await prisma.authSession.findUnique({
        where: { id: sid },
      });
      assert.equal(afterRow.tokenHash, sha256Hex(ok.refreshToken));
      assert.equal(afterRow.previousTokenHash, sha256Hex(t1.refreshToken));
    });

    it('7. refresh when post-rotation audit fails revokes session (fail-closed), never restores old hash, and rejects reuse', async () => {
      const user = await makeUser();
      const t1 = await loginDirect(user);
      const sid = decodeJwt(t1.accessToken).sid;

      const originalAudit = authService.audit;
      const auditCalls = [];
      authService.audit = {
        record: async (entry) => {
          auditCalls.push(entry);
          if (entry.action === 'AUTH_TOKEN_REFRESH') {
            throw new Error('INJECTED_POST_ROTATION_AUDIT_FAILURE');
          }
          return originalAudit.record(entry);
        },
      };

      let res;
      try {
        res = await api('/auth/refresh', {
          method: 'POST',
          body: { refreshToken: t1.refreshToken },
        });
      } finally {
        authService.audit = originalAudit;
      }

      assert.equal(res.status, 401, JSON.stringify(res.body));
      assert.equal(res.body.message, GENERIC_SESSION_MSG);
      assert.equal('accessToken' in res.body, false);
      assert.equal('refreshToken' in res.body, false);

      const row = await prisma.authSession.findUnique({ where: { id: sid } });
      assert.notEqual(
        row.revokedAt,
        null,
        'session must be revoked when post-rotation audit fails',
      );
      assert.match(row.tokenHash, /^[0-9a-f]{64}$/);
      assert.notEqual(
        row.tokenHash,
        sha256Hex(t1.refreshToken),
        'tokenHash must never be rolled back to the old token hash',
      );
      assert.equal(row.previousTokenHash, sha256Hex(t1.refreshToken));
      assert.equal(JSON.stringify(row).includes(t1.refreshToken), false);
      assert.equal(
        JSON.stringify(auditCalls).includes(t1.refreshToken),
        false,
        'raw refresh token must never be passed to audit',
      );

      const refreshAudits = await prisma.auditEvent.findMany({
        where: { resourceId: sid },
      });
      assert.equal(
        refreshAudits.filter((a) => a.action === 'AUTH_TOKEN_REFRESH').length,
        0,
        'no success audit may exist for failed refresh',
      );
      assert.ok(
        refreshAudits.some(
          (a) =>
            a.action === 'AUTH_REFRESH_FAILED' &&
            a.metadata?.reason === 'POST_ROTATION_FAILURE',
        ),
        'POST_ROTATION_FAILURE audit must be recorded when audit recovers',
      );

      // Old token retry is rejected (previousTokenHash + revoked session); never re-authenticates.
      const retryOld = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t1.refreshToken },
      });
      assert.equal(retryOld.status, 401);
      assert.equal(retryOld.body.message, GENERIC_SESSION_MSG);
      assert.equal(
        (await api('/auth/me', { token: t1.accessToken })).status,
        401,
      );
    });

    it('8. refresh reuse detection and denials never fail open when audit storage throws on every write', async () => {
      const user = await makeUser();
      const t1 = await loginDirect(user);
      const sid = decodeJwt(t1.accessToken).sid;
      const t2 = await authService.refresh(t1.refreshToken);

      const originalAudit = authService.audit;
      authService.audit = {
        record: async () => {
          throw new Error('AUDIT_STORE_DOWN');
        },
      };

      try {
        // Reuse of previous token must still revoke session and throw 401 (not 500/raw Error).
        let err1 = null;
        try {
          await authService.refresh(t1.refreshToken);
        } catch (e) {
          err1 = e;
        }
        assertHttpStatus(err1, 401);
        assert.equal(err1.message, GENERIC_SESSION_MSG);

        // Newest token is now invalid because session was revoked -> still 401 during audit outage.
        let err2 = null;
        try {
          await authService.refresh(t2.refreshToken);
        } catch (e) {
          err2 = e;
        }
        assertHttpStatus(err2, 401);

        // Unknown token denial path (AUDIT_REFRESH_FAILED write throws) -> still 401.
        let err3 = null;
        try {
          await authService.refresh(randomBytes(32).toString('base64url'));
        } catch (e) {
          err3 = e;
        }
        assertHttpStatus(err3, 401);
      } finally {
        authService.audit = originalAudit;
      }

      const row = await prisma.authSession.findUnique({ where: { id: sid } });
      assert.notEqual(
        row.revokedAt,
        null,
        'reuse must revoke session even when audit writes fail',
      );

      const httpNewest = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t2.refreshToken },
      });
      assert.equal(httpNewest.status, 401);
      assert.equal(httpNewest.body.message, GENERIC_SESSION_MSG);
    });
  },
);
