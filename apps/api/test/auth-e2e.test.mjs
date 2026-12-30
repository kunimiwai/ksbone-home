import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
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
const { ValidationPipe } = require('@nestjs/common');
const { JwtService } = require('@nestjs/jwt');
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

const { AppModule } = require('../dist/app.module.js');
const { configureApp } = require('../dist/app.configure.js');
const { AuthService } = require('../dist/auth/auth.service.js');
const { RegisterDto } = require('../dist/auth/auth.dto.js');

const PASSWORD = 'TestPassword!23456';
const GENERIC_SESSION_MSG = 'Sesi tidak valid atau kedaluwarsa';
const GENERIC_LOGIN_MSG = 'Email atau kata sandi tidak valid';
const ALL_ROLES = [
  'CUSTOMER',
  'FISIOTERAPIS',
  'ADMIN',
  'FAT',
  'MANAGEMENT',
  'SUPERADMIN',
];

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');
const seedPath = path.join(apiDir, 'prisma', 'seed.mjs');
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
  sessions: new Set(),
  services: new Set(),
};

let app = null;
let baseUrl = '';
let authService = null;

const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');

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
  const email = `p2-${randomUUID()}@example.test`;
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: {
      email,
      fullName: `SYNTHETIC P2 ${role}`,
      passwordHash,
      role,
      status,
    },
  });
  created.users.add(user.id);
  return user;
}

// Uses HTTP /auth/login (shares 10 req/min per-IP limit — reserved for login-specific tests).
async function loginHttp(user, password = PASSWORD) {
  const r = await api('/auth/login', {
    method: 'POST',
    body: { email: user.email, password },
  });
  assert.equal(r.status, 200, `login failed: ${JSON.stringify(r.body)}`);
  const claims = decodeJwt(r.body.accessToken);
  created.sessions.add(claims.sid);
  return r.body;
}

// Uses the exact AuthService.login code path (Argon2 verify + DB session + signed JWT)
// without consuming the per-IP HTTP login rate-limit budget for token setup.
async function loginDirect(user) {
  const res = await authService.login(
    { email: user.email, password: PASSWORD },
    { userAgent: 'ksbone-p2-e2e' },
  );
  const claims = decodeJwt(res.accessToken);
  created.sessions.add(claims.sid);
  return res;
}

async function expectServiceLogin401(user, password = PASSWORD) {
  let caught = null;
  try {
    await authService.login({ email: user.email, password });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, 'Expected login to fail with 401 but it succeeded');
  const status =
    typeof caught.getStatus === 'function' ? caught.getStatus() : caught.status;
  assert.equal(status, 401);
  assert.equal(caught.message, GENERIC_LOGIN_MSG);
}

describe(
  'Phase 2 identity, sessions, RBAC and audit E2E',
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
    });

    after(async () => {
      try {
        const userIds = [...created.users];
        let sessionIds = [...created.sessions];
        if (prisma && userIds.length) {
          const dbSessions = await prisma.authSession.findMany({
            where: { userId: { in: userIds } },
            select: { id: true },
          });
          sessionIds = [
            ...new Set([...sessionIds, ...dbSessions.map((s) => s.id)]),
          ];
          const resourceIds = [...userIds, ...sessionIds, ...created.bookings];
          await prisma.auditEvent.deleteMany({
            where: {
              OR: [
                { actorId: { in: userIds } },
                { resourceId: { in: resourceIds } },
              ],
            },
          });
          const cleanupBookings = await prisma.booking.findMany({
            where: {
              OR: [
                { id: { in: [...created.bookings] } },
                { customerId: { in: userIds } },
              ],
            },
            select: { id: true },
          });
          const cleanupBookingIds = cleanupBookings.map((b) => b.id);
          if (cleanupBookingIds.length) {
            await prisma.payment.deleteMany({
              where: { bookingId: { in: cleanupBookingIds } },
            });
          }
          await prisma.authSession.deleteMany({
            where: {
              OR: [{ userId: { in: userIds } }, { id: { in: sessionIds } }],
            },
          });
          await prisma.booking.deleteMany({
            where: {
              OR: [
                { id: { in: [...created.bookings] } },
                { customerId: { in: userIds } },
              ],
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
        console.error('E2E cleanup error:', error?.message ?? error);
      } finally {
        if (app) await app.close();
        if (prisma) await prisma.$disconnect();
      }
    });

    it('1. public health works while protected endpoints without token return 401', async () => {
      const health = await api('/health');
      assert.equal(health.status, 200);
      assert.deepEqual(health.body, {
        status: 'ok',
        service: 'ksbone-home-api',
        stage: 'foundation',
      });

      const me = await api('/auth/me');
      const bookings = await api('/bookings');
      const rolePatch = await api(`/users/${randomUUID()}/role`, {
        method: 'PATCH',
        body: { role: 'ADMIN' },
      });
      for (const r of [me, bookings, rolePatch]) {
        assert.equal(r.status, 401, JSON.stringify(r.body));
        assert.equal(r.body.message, GENERIC_SESSION_MSG);
      }
    });

    it('2. valid registration creates CUSTOMER user with argon2id hash and generic response', async () => {
      const email = `p2-reg-${randomUUID()}@example.test`;
      const res = await api('/auth/register', {
        method: 'POST',
        body: { email, password: PASSWORD, fullName: 'P2 Register Test' },
      });
      assert.equal(res.status, 201);
      assert.deepEqual(Object.keys(res.body), ['message']);
      assert.equal(typeof res.body.message, 'string');
      assert.equal(res.body.password, undefined);
      assert.equal(res.body.accessToken, undefined);
      assert.equal(res.body.refreshToken, undefined);

      const user = await prisma.user.findUnique({ where: { email } });
      assert.ok(user, 'registered user must exist in DB');
      created.users.add(user.id);
      assert.equal(user.role, 'CUSTOMER');
      assert.equal(user.status, 'ACTIVE');
      assert.ok(user.passwordHash.startsWith('$argon2id$'));
      assert.notEqual(user.passwordHash, PASSWORD);

      const login = await loginHttp(user);
      assert.ok(login.accessToken);
      assert.ok(login.refreshToken);

      const audits = await prisma.auditEvent.findMany({
        where: {
          action: 'AUTH_REGISTER_SUCCESS',
          actorId: user.id,
          resourceId: user.id,
        },
      });
      assert.ok(audits.length >= 1, 'AUTH_REGISTER_SUCCESS audit missing');
    });

    it('3. registration DTO validation rejects invalid email, short password and missing fullName', async () => {
      // Run through the exact global ValidationPipe config with RegisterDto so we do not
      // exhaust the 5 req/min per-IP HTTP register budget needed by HTTP register tests.
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });
      const marker1 = `P2 Invalid Email ${randomUUID()}`;
      const marker2 = `P2 Short Password ${randomUUID()}`;
      const email3 = `p2-missing-name-${randomUUID()}@example.test`;

      const invalidPayloads = [
        {
          email: 'not-an-email',
          password: PASSWORD,
          fullName: marker1,
        },
        {
          email: `p2-short-${randomUUID()}@example.test`,
          password: 'short',
          fullName: marker2,
        },
        {
          email: email3,
          password: PASSWORD,
        },
      ];

      for (const payload of invalidPayloads) {
        await assert.rejects(
          pipe.transform(payload, {
            type: 'body',
            metatype: RegisterDto,
          }),
          (err) => {
            const status =
              typeof err.getStatus === 'function'
                ? err.getStatus()
                : err.status;
            assert.equal(status, 400);
            return true;
          },
        );
      }

      assert.equal(
        await prisma.user.count({ where: { fullName: marker1 } }),
        0,
      );
      assert.equal(
        await prisma.user.count({ where: { fullName: marker2 } }),
        0,
      );
      assert.equal(await prisma.user.count({ where: { email: email3 } }), 0);
    });

    it('4. registration mass assignment of role/status is rejected and creates no user', async () => {
      const email = `p2-mass-${randomUUID()}@example.test`;
      const res = await api('/auth/register', {
        method: 'POST',
        body: {
          email,
          password: PASSWORD,
          fullName: 'Mass Assignment Test',
          role: 'SUPERADMIN',
          status: 'ACTIVE',
        },
      });
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(await prisma.user.findUnique({ where: { email } }), null);
    });

    it('5. registration responses do not enumerate existing or differently-cased emails', async () => {
      const start = new Date();
      const email = `p2-enum-${randomUUID()}@example.test`;
      const body = { email, password: PASSWORD, fullName: 'Enum Test User' };

      const r1 = await api('/auth/register', { method: 'POST', body });
      const r2 = await api('/auth/register', { method: 'POST', body });
      const r3 = await api('/auth/register', {
        method: 'POST',
        body: { ...body, email: email.toUpperCase() },
      });

      for (const r of [r1, r2, r3]) assert.equal(r.status, 201);
      assert.deepEqual(r1.body, r2.body);
      assert.deepEqual(r1.body, r3.body);

      const users = await prisma.user.findMany({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
      assert.equal(users.length, 1);
      created.users.add(users[0].id);

      const dupAudits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_REGISTER_DUPLICATE', createdAt: { gte: start } },
      });
      assert.ok(dupAudits.length >= 1, 'AUTH_REGISTER_DUPLICATE audit missing');
      for (const row of dupAudits) {
        const serialized = JSON.stringify(row).toLowerCase();
        assert.ok(!serialized.includes(email.toLowerCase()));
      }
    });

    it('6. password hashing verifies correct password and wrong password fails 401', async () => {
      const user = await makeUser();
      assert.ok(user.passwordHash.startsWith('$argon2id$'));
      assert.notEqual(user.passwordHash, PASSWORD);
      assert.equal(await argon2.verify(user.passwordHash, PASSWORD), true);
      assert.equal(
        await argon2.verify(user.passwordHash, 'WrongPassword!999'),
        false,
      );

      const okLogin = await loginHttp(user);
      assert.equal(okLogin.user.id, user.id);

      const bad = await api('/auth/login', {
        method: 'POST',
        body: { email: user.email, password: 'WrongPassword!999' },
      });
      assert.equal(bad.status, 401);
      assert.equal(bad.body.message, GENERIC_LOGIN_MSG);
    });

    it('7. login success returns tokens with expected JWT claims and hashed DB session token', async () => {
      const user = await makeUser({ role: 'FISIOTERAPIS' });
      const login = await loginHttp(user);

      assert.equal(login.tokenType, 'Bearer');
      assert.equal(login.expiresIn, 900);
      assert.equal(typeof login.accessToken, 'string');
      assert.equal(typeof login.refreshToken, 'string');
      assert.ok(login.refreshToken.length >= 20);
      assert.equal('passwordHash' in login.user, false);
      assert.deepEqual(
        Object.keys(login.user).sort(),
        ['email', 'fullName', 'id', 'role'].sort(),
      );

      const claims = decodeJwt(login.accessToken);
      assert.equal(claims.sub, user.id);
      assert.equal(typeof claims.sid, 'string');
      assert.equal(claims.role, user.role);
      assert.equal(claims.iss, 'ksbone-home');
      assert.equal(claims.aud, 'ksbone-clients');
      assert.equal(claims.exp - claims.iat, 900);
      assert.ok(typeof claims.jti === 'string' && claims.jti.length > 0);

      const session = await prisma.authSession.findUnique({
        where: { id: claims.sid },
      });
      assert.ok(session, 'AuthSession row must exist');
      assert.equal(session.userId, user.id);
      assert.equal(session.tokenHash, sha256Hex(login.refreshToken));
      assert.match(session.tokenHash, /^[0-9a-f]{64}$/);
      assert.notEqual(session.tokenHash, login.refreshToken);
      assert.equal(JSON.stringify(session).includes(login.refreshToken), false);
    });

    it('8. login failures for unknown, wrong password and non-active accounts are indistinguishable', async () => {
      const start = new Date();
      const active = await makeUser({ status: 'ACTIVE' });
      const pending = await makeUser({ status: 'PENDING' });
      const suspended = await makeUser({ status: 'SUSPENDED' });
      const disabled = await makeUser({ status: 'DISABLED' });
      const unknownEmail = `p2-missing-${randomUUID()}@example.test`;

      const attempts = [
        { email: unknownEmail, password: PASSWORD },
        { email: active.email, password: 'WrongPassword!999' },
        { email: pending.email, password: PASSWORD },
        { email: suspended.email, password: PASSWORD },
        { email: disabled.email, password: PASSWORD },
      ];

      const responses = [];
      for (const body of attempts) {
        responses.push(await api('/auth/login', { method: 'POST', body }));
      }
      for (const r of responses) {
        assert.equal(r.status, 401);
        assert.equal(r.body.message, GENERIC_LOGIN_MSG);
      }
      for (let i = 1; i < responses.length; i++) {
        assert.deepEqual(responses[i].body, responses[0].body);
      }
      assert.deepEqual(responses[0].body, {
        statusCode: 401,
        message: GENERIC_LOGIN_MSG,
        error: 'Unauthorized',
      });

      const audits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_LOGIN_FAILED', createdAt: { gte: start } },
      });
      const expectedActorIds = [
        active.id,
        pending.id,
        suspended.id,
        disabled.id,
      ];
      for (const id of expectedActorIds) {
        assert.ok(
          audits.some((a) => a.actorId === id),
          `AUTH_LOGIN_FAILED audit missing for ${id}`,
        );
      }
      for (const a of audits) {
        const s = JSON.stringify(a);
        assert.ok(!s.includes(PASSWORD));
        assert.ok(!s.includes('WrongPassword!999'));
      }
    });

    it('9. AuthGuard rejects forged, expired, wrong-issuer/audience and unknown-session JWTs', async () => {
      const user = await makeUser();
      const login = await loginDirect(user);
      const validClaims = decodeJwt(login.accessToken);
      const secret = process.env.JWT_ACCESS_SECRET;
      const jwt = new JwtService({ secret });
      const baseClaims = {
        sub: user.id,
        sid: validClaims.sid,
        role: user.role,
        jti: randomUUID(),
      };

      const wrongSecretToken = await new JwtService({
        secret: 'wrong-secret-key-not-the-server-secret',
      }).signAsync(baseClaims, {
        issuer: 'ksbone-home',
        audience: 'ksbone-clients',
        expiresIn: 900,
      });
      const expiredToken = await jwt.signAsync(baseClaims, {
        issuer: 'ksbone-home',
        audience: 'ksbone-clients',
        expiresIn: -60,
      });
      const wrongIssuerToken = await jwt.signAsync(baseClaims, {
        issuer: 'evil-issuer',
        audience: 'ksbone-clients',
        expiresIn: 900,
      });
      const wrongAudienceToken = await jwt.signAsync(baseClaims, {
        issuer: 'ksbone-home',
        audience: 'other-audience',
        expiresIn: 900,
      });
      const unknownSessionToken = await jwt.signAsync(
        { ...baseClaims, sid: randomUUID() },
        { issuer: 'ksbone-home', audience: 'ksbone-clients', expiresIn: 900 },
      );

      for (const token of [
        wrongSecretToken,
        expiredToken,
        wrongIssuerToken,
        wrongAudienceToken,
        unknownSessionToken,
      ]) {
        const res = await api('/auth/me', { token });
        assert.equal(res.status, 401, JSON.stringify(res.body));
        assert.equal(res.body.message, GENERIC_SESSION_MSG);
      }

      const ok = await api('/auth/me', { token: login.accessToken });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.id, user.id);
    });

    it('10. account status changes revoke sessions and block access and login until reactivated', async () => {
      const target = await makeUser({ status: 'ACTIVE' });
      const admin = await makeUser({ role: 'ADMIN' });
      const t = await loginDirect(target);
      const at = await loginDirect(admin);

      const suspend = await api(`/users/${target.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'SUSPENDED' },
      });
      assert.equal(suspend.status, 200, JSON.stringify(suspend.body));
      assert.equal(suspend.body.status, 'SUSPENDED');
      assert.equal('passwordHash' in suspend.body, false);

      const audits = await prisma.auditEvent.findMany({
        where: {
          action: 'USER_STATUS_CHANGED',
          actorId: admin.id,
          resourceId: target.id,
        },
      });
      assert.ok(
        audits.some(
          (a) =>
            a.metadata?.fromStatus === 'ACTIVE' &&
            a.metadata?.toStatus === 'SUSPENDED',
        ),
      );

      assert.equal(
        (await api('/auth/me', { token: t.accessToken })).status,
        401,
      );
      const oldRefresh = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t.refreshToken },
      });
      assert.equal(oldRefresh.status, 401);
      assert.equal(oldRefresh.body.message, GENERIC_SESSION_MSG);

      await expectServiceLogin401(target, PASSWORD);

      const reactivate = await api(`/users/${target.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'ACTIVE' },
      });
      assert.equal(reactivate.status, 200);
      assert.equal(reactivate.body.status, 'ACTIVE');

      const fresh = await authService.login({
        email: target.email,
        password: PASSWORD,
      });
      created.sessions.add(decodeJwt(fresh.accessToken).sid);
      assert.equal(
        (await api('/auth/me', { token: fresh.accessToken })).status,
        200,
      );

      // Also verify DISABLED status blocks both fresh login and old session tokens.
      const t2 = await authService.login({
        email: target.email,
        password: PASSWORD,
      });
      const disable = await api(`/users/${target.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'DISABLED' },
      });
      assert.equal(disable.status, 200);
      assert.equal(
        (await api('/auth/me', { token: t2.accessToken })).status,
        401,
      );
      await expectServiceLogin401(target, PASSWORD);
    });

    it('11. refresh token rotation issues new token, updates hashes and keeps session id', async () => {
      const user = await makeUser();
      const t1 = await loginDirect(user);
      const sid = decodeJwt(t1.accessToken).sid;
      const beforeRow = await prisma.authSession.findUnique({
        where: { id: sid },
      });
      assert.equal(beforeRow.tokenHash, sha256Hex(t1.refreshToken));

      const r = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t1.refreshToken },
      });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.tokenType, 'Bearer');
      assert.equal(r.body.expiresIn, 900);
      assert.ok(r.body.refreshToken !== t1.refreshToken);
      assert.ok(r.body.accessToken);
      assert.equal(r.body.user.id, user.id);

      const afterRow = await prisma.authSession.findUnique({
        where: { id: sid },
      });
      assert.equal(afterRow.id, sid);
      assert.equal(afterRow.tokenHash, sha256Hex(r.body.refreshToken));
      assert.equal(afterRow.previousTokenHash, sha256Hex(t1.refreshToken));
      assert.equal(
        afterRow.expiresAt.getTime(),
        beforeRow.expiresAt.getTime(),
        'absolute session expiry must not be extended',
      );
      assert.equal(
        JSON.stringify(afterRow).includes(r.body.refreshToken),
        false,
      );

      assert.equal(
        (await api('/auth/me', { token: r.body.accessToken })).status,
        200,
      );
      assert.equal(
        (await api('/auth/me', { token: t1.accessToken })).status,
        200,
      );

      const r2 = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: r.body.refreshToken },
      });
      assert.equal(r2.status, 200, JSON.stringify(r2.body));
      assert.notEqual(r2.body.refreshToken, r.body.refreshToken);
    });

    it('12. refresh token reuse revokes session and invalidates newest tokens', async () => {
      const user = await makeUser();
      const t1 = await loginDirect(user);
      const rotated = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t1.refreshToken },
      });
      assert.equal(rotated.status, 200);
      const r2 = rotated.body;
      const sid = decodeJwt(r2.accessToken).sid;
      created.sessions.add(sid);

      const reuse = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t1.refreshToken },
      });
      assert.equal(reuse.status, 401);
      assert.equal(reuse.body.message, GENERIC_SESSION_MSG);

      const reuseAudits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_TOKEN_REUSE', resourceId: sid },
      });
      assert.ok(reuseAudits.length >= 1, 'AUTH_TOKEN_REUSE audit missing');

      const sessionRow = await prisma.authSession.findUnique({
        where: { id: sid },
      });
      assert.ok(
        sessionRow.revokedAt !== null,
        'session must be revoked on reuse',
      );

      const presentNewest = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: r2.refreshToken },
      });
      assert.equal(presentNewest.status, 401);

      assert.equal(
        (await api('/auth/me', { token: r2.accessToken })).status,
        401,
      );
    });

    it('13. expired session rejects both refresh and access tokens and audits EXPIRED', async () => {
      const user = await makeUser();
      const t = await loginDirect(user);
      const sid = decodeJwt(t.accessToken).sid;

      await prisma.authSession.update({
        where: { id: sid },
        data: { expiresAt: new Date(Date.now() - 60000) },
      });

      const refresh = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: t.refreshToken },
      });
      assert.equal(refresh.status, 401);
      assert.equal(refresh.body.message, GENERIC_SESSION_MSG);

      assert.equal(
        (await api('/auth/me', { token: t.accessToken })).status,
        401,
      );

      const audits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_REFRESH_FAILED', resourceId: sid },
      });
      assert.ok(
        audits.some((a) => a.metadata?.reason === 'EXPIRED'),
        'AUTH_REFRESH_FAILED with reason EXPIRED missing',
      );
    });

    it('14. logout revokes only current session and session listing hides token hashes', async () => {
      const user = await makeUser();
      const a = await loginDirect(user);
      const b = await loginDirect(user);
      const sidA = decodeJwt(a.accessToken).sid;
      const sidB = decodeJwt(b.accessToken).sid;

      const logout = await api('/auth/logout', {
        method: 'POST',
        token: a.accessToken,
      });
      assert.equal(logout.status, 200);
      assert.deepEqual(logout.body, { success: true });

      const audits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_LOGOUT', resourceId: sidA, actorId: user.id },
      });
      assert.ok(audits.length >= 1, 'AUTH_LOGOUT audit missing');

      assert.equal(
        (await api('/auth/me', { token: a.accessToken })).status,
        401,
      );
      const refreshA = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: a.refreshToken },
      });
      assert.equal(refreshA.status, 401);

      assert.equal(
        (await api('/auth/me', { token: b.accessToken })).status,
        200,
      );

      const list = await api('/auth/sessions', { token: b.accessToken });
      assert.equal(list.status, 200);
      assert.ok(Array.isArray(list.body));
      assert.equal(list.body.filter((s) => s.current).length, 1);
      const currentItem = list.body.find((s) => s.current);
      assert.equal(currentItem.id, sidB);
      for (const s of list.body) {
        assert.equal('tokenHash' in s, false);
        assert.equal('previousTokenHash' in s, false);
      }
      const serializedList = JSON.stringify(list.body);
      assert.ok(!serializedList.includes(a.refreshToken));
      assert.ok(!serializedList.includes(b.refreshToken));
      assert.ok(!serializedList.includes(sha256Hex(b.refreshToken)));

      const rotateB = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: b.refreshToken },
      });
      assert.equal(rotateB.status, 200);
      assert.notEqual(rotateB.body.refreshToken, b.refreshToken);
    });

    it('15. logout-all revokes all sessions of current user only', async () => {
      const user = await makeUser();
      const a = await loginDirect(user);
      const b = await loginDirect(user);
      const other = await makeUser();
      const c = await loginDirect(other);

      const res = await api('/auth/logout-all', {
        method: 'POST',
        token: a.accessToken,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.ok(res.body.revokedCount >= 2, JSON.stringify(res.body));

      const audits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_LOGOUT_ALL', actorId: user.id },
      });
      assert.ok(audits.length >= 1, 'AUTH_LOGOUT_ALL audit missing');

      assert.equal(
        (await api('/auth/me', { token: a.accessToken })).status,
        401,
      );
      assert.equal(
        (await api('/auth/me', { token: b.accessToken })).status,
        401,
      );
      assert.equal(
        (
          await api('/auth/refresh', {
            method: 'POST',
            body: { refreshToken: a.refreshToken },
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await api('/auth/refresh', {
            method: 'POST',
            body: { refreshToken: b.refreshToken },
          })
        ).status,
        401,
      );
      assert.equal(
        (await api('/auth/me', { token: c.accessToken })).status,
        200,
      );
    });

    it('16. revoke specific session endpoint enforces ownership and existence', async () => {
      const user = await makeUser();
      const a = await loginDirect(user);
      const b = await loginDirect(user);
      const sidB = decodeJwt(b.accessToken).sid;

      const revokeB = await api(`/auth/sessions/${sidB}`, {
        method: 'DELETE',
        token: a.accessToken,
      });
      assert.equal(revokeB.status, 200);
      assert.deepEqual(revokeB.body, { success: true });

      const audits = await prisma.auditEvent.findMany({
        where: { action: 'AUTH_SESSION_REVOKE', resourceId: sidB },
      });
      assert.ok(audits.length >= 1, 'AUTH_SESSION_REVOKE audit missing');

      assert.equal(
        (await api('/auth/me', { token: b.accessToken })).status,
        401,
      );
      assert.equal(
        (
          await api('/auth/refresh', {
            method: 'POST',
            body: { refreshToken: b.refreshToken },
          })
        ).status,
        401,
      );
      assert.equal(
        (await api('/auth/me', { token: a.accessToken })).status,
        200,
      );

      assert.equal(
        (
          await api('/auth/sessions/not-a-uuid', {
            method: 'DELETE',
            token: a.accessToken,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await api(`/auth/sessions/${randomUUID()}`, {
            method: 'DELETE',
            token: a.accessToken,
          })
        ).status,
        404,
      );

      const victim = await makeUser();
      const e = await loginDirect(victim);
      const sidE = decodeJwt(e.accessToken).sid;
      const stranger = await makeUser();
      const d = await loginDirect(stranger);

      const foreignDelete = await api(`/auth/sessions/${sidE}`, {
        method: 'DELETE',
        token: d.accessToken,
      });
      assert.equal(foreignDelete.status, 403);
      assert.equal(foreignDelete.body.message, 'Akses ditolak');

      const denyAudits = await prisma.auditEvent.findMany({
        where: {
          action: 'ACCESS_DENIED',
          actorId: stranger.id,
          resourceId: sidE,
        },
      });
      assert.ok(
        denyAudits.length >= 1,
        'ACCESS_DENIED audit for session revoke missing',
      );
      assert.equal(
        (await api('/auth/me', { token: e.accessToken })).status,
        200,
      );
    });

    it('17. all six roles can authenticate and access /auth/me', async () => {
      for (const role of ALL_ROLES) {
        const user = await makeUser({ role, status: 'ACTIVE' });
        const login = await loginDirect(user);
        const res = await api('/auth/me', { token: login.accessToken });
        assert.equal(res.status, 200, `role ${role} failed /auth/me`);
        assert.equal(res.body.id, user.id);
        assert.equal(res.body.role, role);
        assert.equal(res.body.status, 'ACTIVE');
        assert.equal('passwordHash' in res.body, false);
      }
    });

    it('18. non-admin roles denied on user admin endpoints and admin role change revokes target sessions', async () => {
      const target = await makeUser({ role: 'CUSTOMER' });
      const targetOldLogin = await loginDirect(target);

      for (const role of ['CUSTOMER', 'FISIOTERAPIS', 'FAT', 'MANAGEMENT']) {
        const actor = await makeUser({ role });
        const at = await loginDirect(actor);

        const roleRes = await api(`/users/${target.id}/role`, {
          method: 'PATCH',
          token: at.accessToken,
          body: { role: 'FISIOTERAPIS' },
        });
        assert.equal(roleRes.status, 403);
        assert.equal(roleRes.body.message, 'Akses ditolak');

        const statusRes = await api(`/users/${target.id}/status`, {
          method: 'PATCH',
          token: at.accessToken,
          body: { status: 'SUSPENDED' },
        });
        assert.equal(statusRes.status, 403);
        assert.equal(statusRes.body.message, 'Akses ditolak');

        const denyCount = await prisma.auditEvent.count({
          where: { action: 'ACCESS_DENIED', actorId: actor.id },
        });
        assert.ok(denyCount >= 2, `expected ACCESS_DENIED audits for ${role}`);
      }

      const unchanged = await prisma.user.findUnique({
        where: { id: target.id },
      });
      assert.equal(unchanged.role, 'CUSTOMER');
      assert.equal(unchanged.status, 'ACTIVE');

      const admin = await makeUser({ role: 'ADMIN' });
      const at = await loginDirect(admin);

      const invalidEnum = await api(`/users/${target.id}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'NOT_A_ROLE' },
      });
      assert.equal(invalidEnum.status, 400);

      const notFound = await api(`/users/${randomUUID()}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'FAT' },
      });
      assert.equal(notFound.status, 404);

      const promote = await api(`/users/${target.id}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'FISIOTERAPIS' },
      });
      assert.equal(promote.status, 200, JSON.stringify(promote.body));
      assert.equal(promote.body.role, 'FISIOTERAPIS');
      assert.equal('passwordHash' in promote.body, false);

      assert.equal(
        (await api('/auth/me', { token: targetOldLogin.accessToken })).status,
        401,
        'target old access token must be rejected after role change',
      );

      const relogin = await loginDirect(target);
      const me = await api('/auth/me', { token: relogin.accessToken });
      assert.equal(me.status, 200);
      assert.equal(me.body.role, 'FISIOTERAPIS');

      const audits = await prisma.auditEvent.findMany({
        where: {
          action: 'USER_ROLE_CHANGED',
          resourceId: target.id,
          actorId: admin.id,
        },
      });
      assert.ok(audits.length >= 1, 'USER_ROLE_CHANGED audit missing');
      const meta = audits[audits.length - 1].metadata;
      assert.equal(meta.fromRole, 'CUSTOMER');
      assert.equal(meta.toRole, 'FISIOTERAPIS');
      const s = JSON.stringify(audits[audits.length - 1]);
      assert.ok(!s.includes(targetOldLogin.accessToken));
      assert.ok(!s.includes(targetOldLogin.refreshToken));
      assert.ok(!s.includes(PASSWORD));
    });

    it('19. privilege escalation and self-changes blocked on admin endpoints', async () => {
      const admin = await makeUser({ role: 'ADMIN' });
      const superadmin = await makeUser({ role: 'SUPERADMIN' });
      const victim = await makeUser({ role: 'CUSTOMER' });
      const victim2 = await makeUser({ role: 'CUSTOMER' });

      const at = await loginDirect(admin);
      const sat = await loginDirect(superadmin);

      const r1 = await api(`/users/${victim.id}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'SUPERADMIN' },
      });
      assert.equal(r1.status, 403);
      assert.equal(r1.body.message, 'Akses ditolak');
      assert.equal(
        (await prisma.user.findUnique({ where: { id: victim.id } })).role,
        'CUSTOMER',
      );

      const r2 = await api(`/users/${superadmin.id}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'ADMIN' },
      });
      assert.equal(r2.status, 403);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: superadmin.id } })).role,
        'SUPERADMIN',
      );

      const r3 = await api(`/users/${superadmin.id}/status`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { status: 'SUSPENDED' },
      });
      assert.equal(r3.status, 403);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: superadmin.id } })).status,
        'ACTIVE',
      );

      const privAudits = await prisma.auditEvent.findMany({
        where: {
          action: 'ACCESS_DENIED',
          actorId: admin.id,
          resourceId: { in: [victim.id, superadmin.id] },
        },
      });
      assert.ok(
        privAudits.some((a) => a.metadata?.reason === 'PRIVILEGE_ESCALATION'),
      );

      const r4 = await api(`/users/${admin.id}/role`, {
        method: 'PATCH',
        token: at.accessToken,
        body: { role: 'SUPERADMIN' },
      });
      assert.equal(r4.status, 403);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: admin.id } })).role,
        'ADMIN',
      );

      const r5 = await api(`/users/${superadmin.id}/role`, {
        method: 'PATCH',
        token: sat.accessToken,
        body: { role: 'CUSTOMER' },
      });
      assert.equal(r5.status, 403);
      const r6 = await api(`/users/${superadmin.id}/status`, {
        method: 'PATCH',
        token: sat.accessToken,
        body: { status: 'SUSPENDED' },
      });
      assert.equal(r6.status, 403);
      assert.equal(
        (await prisma.user.findUnique({ where: { id: superadmin.id } })).status,
        'ACTIVE',
      );

      const grantBySuperadmin = await api(`/users/${victim2.id}/role`, {
        method: 'PATCH',
        token: sat.accessToken,
        body: { role: 'SUPERADMIN' },
      });
      assert.equal(
        grantBySuperadmin.status,
        200,
        JSON.stringify(grantBySuperadmin.body),
      );
      assert.equal(grantBySuperadmin.body.role, 'SUPERADMIN');
      assert.equal(
        (await prisma.user.findUnique({ where: { id: victim2.id } })).role,
        'SUPERADMIN',
      );
      const grantAudit = await prisma.auditEvent.findMany({
        where: {
          action: 'USER_ROLE_CHANGED',
          actorId: superadmin.id,
          resourceId: victim2.id,
        },
      });
      assert.ok(grantAudit.length >= 1);
    });

    it('20. booking ownership, therapist assignment, role and mass-assignment rules enforced', async () => {
      const service = await prisma.service.create({
        data: {
          name: `SYNTHETIC P2 Service ${randomUUID().slice(0, 8)}`,
          durationMinutes: 45,
          priceIdr: 125000,
          active: true,
        },
      });
      created.services.add(service.id);

      const c1 = await makeUser({ role: 'CUSTOMER' });
      const c2 = await makeUser({ role: 'CUSTOMER' });
      const t1 = await makeUser({ role: 'FISIOTERAPIS' });
      const t2 = await makeUser({ role: 'FISIOTERAPIS' });
      const fat = await makeUser({ role: 'FAT' });
      const management = await makeUser({ role: 'MANAGEMENT' });
      const admin = await makeUser({ role: 'ADMIN' });

      const [tc1, tc2, tt1, tt2, tfat, tmg, ta] = await Promise.all([
        loginDirect(c1),
        loginDirect(c2),
        loginDirect(t1),
        loginDirect(t2),
        loginDirect(fat),
        loginDirect(management),
        loginDirect(admin),
      ]);

      const createBody = {
        serviceId: service.id,
        scheduledAt: '2031-05-01T08:00:00.000Z',
        address: 'Jl. Uji Sintetis No. 123, Jakarta',
        notes: 'P2 synthetic booking',
      };

      const createRes = await api('/bookings', {
        method: 'POST',
        token: tc1.accessToken,
        body: createBody,
      });
      assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
      const b1 = createRes.body;
      created.bookings.add(b1.id);
      assert.equal(b1.customerId, c1.id);
      assert.equal(b1.priceSnapshotIdr, service.priceIdr);
      assert.equal(b1.status, 'REQUESTED');

      const massRes = await api('/bookings', {
        method: 'POST',
        token: tc1.accessToken,
        body: {
          ...createBody,
          priceSnapshotIdr: 1,
          customerId: c2.id,
          role: 'ADMIN',
        },
      });
      assert.equal(massRes.status, 400);
      assert.equal(
        await prisma.booking.count({ where: { customerId: c1.id } }),
        1,
        'mass-assignment attempt must not create a booking',
      );

      const listC1 = await api('/bookings', { token: tc1.accessToken });
      assert.equal(listC1.status, 200);
      assert.ok(listC1.body.some((b) => b.id === b1.id));
      assert.ok(listC1.body.every((b) => b.customerId === c1.id));

      const listC2 = await api('/bookings', { token: tc2.accessToken });
      assert.equal(listC2.status, 200);
      assert.ok(!listC2.body.some((b) => b.id === b1.id));

      const c2Get = await api(`/bookings/${b1.id}`, { token: tc2.accessToken });
      assert.equal(c2Get.status, 403);
      assert.equal(c2Get.body.message, 'Akses ditolak');
      const c2GetAudit = await prisma.auditEvent.count({
        where: { action: 'ACCESS_DENIED', actorId: c2.id },
      });
      assert.ok(c2GetAudit >= 1);

      const c2Cancel = await api(`/bookings/${b1.id}/cancel`, {
        method: 'POST',
        token: tc2.accessToken,
      });
      assert.equal(c2Cancel.status, 403);
      assert.equal(
        (await prisma.booking.findUnique({ where: { id: b1.id } })).status,
        'REQUESTED',
      );

      assert.equal(
        (await api('/bookings/not-a-uuid', { token: tc1.accessToken })).status,
        400,
      );
      assert.equal(
        (await api(`/bookings/${randomUUID()}`, { token: tc1.accessToken }))
          .status,
        404,
      );

      await prisma.booking.update({
        where: { id: b1.id },
        data: { therapistId: t1.id },
      });

      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: tt1.accessToken })).status,
        200,
      );
      const listT1 = await api('/bookings', { token: tt1.accessToken });
      assert.equal(listT1.status, 200);
      assert.ok(listT1.body.some((b) => b.id === b1.id));
      assert.ok(listT1.body.every((b) => b.therapistId === t1.id));

      const t2Get = await api(`/bookings/${b1.id}`, { token: tt2.accessToken });
      assert.equal(t2Get.status, 403);
      const listT2 = await api('/bookings', { token: tt2.accessToken });
      assert.equal(listT2.status, 200);
      assert.ok(!listT2.body.some((b) => b.id === b1.id));

      assert.equal(
        (
          await api('/bookings', {
            method: 'POST',
            token: tt1.accessToken,
            body: createBody,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await api(`/bookings/${b1.id}/cancel`, {
            method: 'POST',
            token: tt1.accessToken,
          })
        ).status,
        403,
      );

      assert.equal(
        (await api(`/bookings/${b1.id}`, { token: ta.accessToken })).status,
        200,
      );
      const adminList = await api('/bookings', { token: ta.accessToken });
      assert.equal(adminList.status, 200);
      assert.ok(adminList.body.some((b) => b.id === b1.id));

      const bAdminRes = await api('/bookings', {
        method: 'POST',
        token: tc2.accessToken,
        body: { ...createBody, scheduledAt: '2031-05-02T08:00:00.000Z' },
      });
      assert.equal(bAdminRes.status, 201);
      created.bookings.add(bAdminRes.body.id);
      const adminCancel = await api(`/bookings/${bAdminRes.body.id}/cancel`, {
        method: 'POST',
        token: ta.accessToken,
      });
      assert.equal(adminCancel.status, 200);
      assert.equal(adminCancel.body.status, 'CANCELLED');

      for (const [u, tok] of [
        [fat, tfat],
        [management, tmg],
      ]) {
        const l = await api('/bookings', { token: tok.accessToken });
        assert.equal(l.status, 403, `${u.role} GET /bookings must be 403`);
        assert.equal(l.body.message, 'Akses ditolak');
        const g = await api(`/bookings/${b1.id}`, { token: tok.accessToken });
        assert.equal(g.status, 403);
        const c = await api('/bookings', {
          method: 'POST',
          token: tok.accessToken,
          body: createBody,
        });
        assert.equal(c.status, 403);
        const denies = await prisma.auditEvent.count({
          where: { action: 'ACCESS_DENIED', actorId: u.id },
        });
        assert.ok(denies >= 2, `expected ACCESS_DENIED audits for ${u.role}`);
      }

      // Owner customer can still cancel their own REQUESTED booking.
      const ownerCancel = await api(`/bookings/${b1.id}/cancel`, {
        method: 'POST',
        token: tc1.accessToken,
      });
      assert.equal(ownerCancel.status, 200);
      assert.equal(ownerCancel.body.status, 'CANCELLED');
    });

    it('21. audit log never contains plaintext passwords, raw tokens or password hashes', async () => {
      const start = new Date();
      const secrets = new Set([PASSWORD, 'SuperSecretPassword!999']);
      const tokenStrings = [];
      const trackTokens = (pair) => {
        tokenStrings.push(pair.accessToken, pair.refreshToken);
      };

      // Registration through real AuthService (avoids per-IP HTTP register cap).
      const regEmail = `p2-audit-${randomUUID()}@example.test`;
      const regPassword = 'RegisterSecret!445566';
      secrets.add(regPassword);
      await authService.register({
        email: regEmail,
        password: regPassword,
        fullName: 'Audit Secret Check',
      });
      const regUser = await prisma.user.findUnique({
        where: { email: regEmail },
      });
      created.users.add(regUser.id);

      const user = await makeUser();
      const admin = await makeUser({ role: 'ADMIN' });

      const login = await authService.login({
        email: user.email,
        password: PASSWORD,
      });
      trackTokens(login);
      created.sessions.add(decodeJwt(login.accessToken).sid);

      let failedLogin = null;
      try {
        await authService.login({
          email: user.email,
          password: 'SuperSecretPassword!999',
        });
      } catch (e) {
        failedLogin = e;
      }
      assert.ok(failedLogin, 'wrong-password login must fail');

      const refreshed = await authService.refresh(login.refreshToken);
      trackTokens(refreshed);
      created.sessions.add(decodeJwt(refreshed.accessToken).sid);

      // Access denial for CUSTOMER on user admin endpoint.
      const denied = await api(`/users/${randomUUID()}/role`, {
        method: 'PATCH',
        token: refreshed.accessToken,
        body: { role: 'ADMIN' },
      });
      assert.equal(denied.status, 403);

      const adminLogin = await loginDirect(admin);
      trackTokens(adminLogin);

      const roleChange = await api(`/users/${user.id}/role`, {
        method: 'PATCH',
        token: adminLogin.accessToken,
        body: { role: 'FISIOTERAPIS' },
      });
      assert.equal(roleChange.status, 200);

      const statusChange = await api(`/users/${user.id}/status`, {
        method: 'PATCH',
        token: adminLogin.accessToken,
        body: { status: 'SUSPENDED' },
      });
      assert.equal(statusChange.status, 200);

      const logoutUser = await makeUser();
      const logoutLogin = await authService.login({
        email: logoutUser.email,
        password: PASSWORD,
      });
      trackTokens(logoutLogin);
      created.sessions.add(decodeJwt(logoutLogin.accessToken).sid);
      const logoutRes = await api('/auth/logout', {
        method: 'POST',
        token: logoutLogin.accessToken,
      });
      assert.equal(logoutRes.status, 200);

      const rows = await prisma.auditEvent.findMany({
        where: { createdAt: { gte: start } },
      });
      assert.ok(rows.length >= 8, 'expected audit rows to have been recorded');
      const actions = new Set(rows.map((r) => r.action));
      for (const expected of [
        'AUTH_REGISTER_SUCCESS',
        'AUTH_LOGIN_SUCCESS',
        'AUTH_LOGIN_FAILED',
        'AUTH_TOKEN_REFRESH',
        'AUTH_LOGOUT',
        'USER_ROLE_CHANGED',
        'USER_STATUS_CHANGED',
        'ACCESS_DENIED',
      ]) {
        assert.ok(actions.has(expected), `missing audit action ${expected}`);
      }

      const hashValues = [regUser.passwordHash, user.passwordHash];
      for (const row of rows) {
        const serialized = JSON.stringify(row);
        assert.ok(
          !serialized.includes('$argon2id$'),
          'argon2 hash leaked in audit',
        );
        for (const secret of secrets) {
          assert.ok(
            !serialized.includes(secret),
            `plaintext password leaked: ${secret.slice(0, 4)}...`,
          );
        }
        for (const hash of hashValues) {
          assert.ok(
            !serialized.includes(hash),
            'passwordHash value leaked in audit',
          );
        }
        for (const token of tokenStrings) {
          if (typeof token === 'string' && token.length > 20) {
            assert.ok(
              !serialized.includes(token),
              'raw token leaked in audit metadata',
            );
          }
        }
      }
    });
  },
);
