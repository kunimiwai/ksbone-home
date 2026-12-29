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
const { configureApp } = require('../dist/app.configure.js');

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
const usedRegisterEmails = [];

let app = null;
let baseUrl = '';

async function api(route, { method = 'GET', body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (body !== undefined) finalHeaders['content-type'] = 'application/json';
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

describe(
  'Phase 2 auth rate limiting, security headers and CORS',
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
    });

    after(async () => {
      try {
        if (prisma && usedRegisterEmails.length) {
          const users = await prisma.user.findMany({
            where: { email: { in: usedRegisterEmails } },
            select: { id: true },
          });
          const ids = users.map((u) => u.id);
          if (ids.length) {
            await prisma.auditEvent.deleteMany({
              where: {
                OR: [{ actorId: { in: ids } }, { resourceId: { in: ids } }],
              },
            });
            await prisma.user.deleteMany({ where: { id: { in: ids } } });
          }
        }
      } catch (error) {
        console.error('Rate-limit cleanup error:', error?.message ?? error);
      } finally {
        if (app) await app.close();
        if (prisma) await prisma.$disconnect();
      }
    });

    it('1. login rate limit allows 10 attempts then returns 429 with Retry-After', async () => {
      const email = `p2-rl-login-${randomUUID()}@example.test`;
      for (let i = 1; i <= 10; i++) {
        const res = await api('/auth/login', {
          method: 'POST',
          body: { email, password: 'wrongpassword123' },
        });
        assert.equal(
          res.status,
          401,
          `request ${i} expected 401, got ${res.status}`,
        );
      }

      const eleventh = await api('/auth/login', {
        method: 'POST',
        body: { email, password: 'wrongpassword123' },
      });
      assert.equal(eleventh.status, 429);
      assert.equal(
        eleventh.body.message,
        'Terlalu banyak permintaan, coba lagi nanti',
      );
      const retryAfter = Number(eleventh.headers.get('retry-after'));
      assert.ok(
        retryAfter >= 1,
        `expected retry-after >= 1, got ${retryAfter}`,
      );
    });

    it('2. registration rate limit allows 5 registrations then returns 429', async () => {
      for (let i = 1; i <= 5; i++) {
        const email = `p2-rl-reg-${randomUUID()}@example.test`;
        usedRegisterEmails.push(email);
        const res = await api('/auth/register', {
          method: 'POST',
          body: {
            email,
            password: 'TestPassword!23456',
            fullName: 'P2 Rate Limit User',
          },
        });
        assert.equal(
          res.status,
          201,
          `register ${i} expected 201, got ${res.status}`,
        );
      }

      const sixthEmail = `p2-rl-reg-${randomUUID()}@example.test`;
      usedRegisterEmails.push(sixthEmail);
      const sixth = await api('/auth/register', {
        method: 'POST',
        body: {
          email: sixthEmail,
          password: 'TestPassword!23456',
          fullName: 'P2 Rate Limit User',
        },
      });
      assert.equal(sixth.status, 429);
      assert.equal(
        sixth.body.message,
        'Terlalu banyak permintaan, coba lagi nanti',
      );
      assert.ok(
        Number(sixth.headers.get('retry-after')) >= 1,
        'expected Retry-After header on registration 429',
      );

      assert.equal(
        await prisma.user.count({ where: { email: sixthEmail } }),
        0,
        '6th registration must not create a user row',
      );
    });

    it('3. refresh rate limit allows 20 attempts then returns 429', async () => {
      const fakeToken = 'a'.repeat(64);
      for (let i = 1; i <= 20; i++) {
        const res = await api('/auth/refresh', {
          method: 'POST',
          body: { refreshToken: fakeToken },
        });
        assert.equal(
          res.status,
          401,
          `refresh ${i} expected 401, got ${res.status}`,
        );
      }

      const twentyFirst = await api('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: fakeToken },
      });
      assert.equal(twentyFirst.status, 429);
      assert.equal(
        twentyFirst.body.message,
        'Terlalu banyak permintaan, coba lagi nanti',
      );
      assert.ok(Number(twentyFirst.headers.get('retry-after')) >= 1);
    });

    it('4. health endpoint is not rate limited and helmet/CORS headers stay intact', async () => {
      for (let i = 0; i < 20; i++) {
        const res = await api('/health');
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      }

      const allowed = await api('/health', {
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(allowed.status, 200);
      assert.equal(
        allowed.headers.get('access-control-allow-origin'),
        'http://localhost:3000',
      );
      assert.equal(
        allowed.headers.get('access-control-allow-credentials'),
        'true',
      );

      const evil = await api('/health', {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(evil.status, 200);
      assert.notEqual(
        evil.headers.get('access-control-allow-origin'),
        'https://evil.example',
      );
    });
  },
);
