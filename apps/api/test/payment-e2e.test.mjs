import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ??= 'test_only_jwt_secret_0123456789abcdef0123456789abcdef';
process.env.CORS_ORIGIN = 'http://localhost:3000';

const require = createRequire(import.meta.url);
require('reflect-metadata');

const { Test } = require('@nestjs/testing');
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');
const { AppModule } = require('../dist/app.module.js');
const { configureApp } = require('../dist/app.configure.js');
const { AuthService } = require('../dist/auth/auth.service.js');
const { BookingsService } = require('../dist/bookings/bookings.service.js');
const { PaymentsService } = require('../dist/payments/payments.service.js');

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const prisma = new PrismaClient();
const PASSWORD = 'P5Password!23456';
const SENSITIVE_KEY = /pass|token|secret|authorization|cookie|hash|address|notes|assessment|complaint|history|findings|goals|interventions|outcome|progress|summary|session|response|followUp|follow_up|diagnosis|clinical|reference|proof|receipt|payout|bank|account|card|amount|refundReason|rejectionReason/i;

const isLocal = (() => {
  try { const u = new URL(process.env.DATABASE_URL || ''); return ['localhost','127.0.0.1','::1'].includes(u.hostname.replace(/^\[|\]$/g,'')); } catch { return false; }
})();
const canRun = !!process.env.DATABASE_URL && isLocal;
const ns = `p5-${randomUUID().slice(0, 8)}`;
const created = { users: [], services: [], bookings: [], methods: [] };
let app, server, agent;

function email(label){ return `${label}-${ns}@example.test`; }
function synthetic(label, extra={}){ return { email: email(label), fullName: `Synthetic ${label}`, ...extra }; }
function json(body, status){ return { status, body }; }
function findCookie(setCookie, name){ const arr = Array.isArray(setCookie)?setCookie:setCookie?[setCookie]:[]; return arr.find(c=>String(c).startsWith(`${name}=`)); }
function cookieHeader(cookies){ return cookies.filter(Boolean).map(c=>String(c).split(';')[0]).join('; '); }
async function request(method, urlPath, { body, token, cookie, idempotencyKey, headers = {} } = {}){
  const res = await fetch(`${server}${urlPath}`, { method, headers: { ...(body!==undefined?{'content-type':'application/json'}:{}), ...(token?{authorization:`Bearer ${token}`}:{}), ...(cookie?{cookie}:{}), ...(idempotencyKey?{'idempotency-key':idempotencyKey}:{}), ...headers }, body: body===undefined?undefined:JSON.stringify(body) });
  const text = await res.text();
  let parsed; try { parsed = text ? JSON.parse(text) : undefined; } catch { parsed = text; }
  return json(parsed, res.status);
}
async function login(actor){ const res = await request('POST','/api/auth/login',{ body:{ email: actor.email, password: PASSWORD } }); assert.equal(res.status,201,`login failed for ${actor.email}: ${JSON.stringify(res.body)}`); return { body: res.body, token: res.body.accessToken, refresh: findCookie(res.headers?.getSetCookie?.() ?? [], 'refresh_token') }; }
async function loginDirect(actor){
  const auth = app.get(AuthService);
  const tokens = await auth.login({ email: actor.email, password: PASSWORD }, { userAgent: 'ksbone-p5-e2e' });
  return { body: tokens, token: tokens.accessToken, refresh: undefined };
}

async function createUser(role, label, extras = {}){
  const data = { email: email(label), fullName: `Synthetic ${label}`, role, status: extras.status ?? 'ACTIVE', passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }), ...(extras.phone?{phone: extras.phone}:{}), ...(extras.address?{address: extras.address}:{}) };
  const user = await prisma.user.create({ data });
  created.users.push(user.id);
  return user;
}
async function createService(label, priceIdr=150000){ const s = await prisma.service.create({ data: { name:`Synthetic ${label} ${ns}`, description:`Synthetic desc ${label}`, durationMinutes:60, priceIdr, active:true } }); created.services.push(s.id); return s; }
async function createMethod(code, name, requiresProof=true){ const m = await prisma.paymentMethod.create({ data:{ code, name, instructions:`Instruksi sintetis ${code}`, requiresProof, active:true, sortOrder:10 } }); created.methods.push(m.id); return m; }
async function createBooking(customer, service, scheduledAt, status='REQUESTED', therapistId=null){ const b = await prisma.booking.create({ data:{ customerId:customer.id, therapistId, serviceId:service.id, scheduledAt, address:'Synthetic address', notes:'Synthetic notes', status, priceSnapshotIdr: service.priceIdr, serviceNameSnapshot: service.name, serviceDurationMinutesSnapshot: service.durationMinutes, statusHistory:{ create:{ fromStatus:null,toStatus:status,reason:'SEEDED' } } } }); created.bookings.push(b.id); return b; }
async function paymentForBooking(bookingId){ return prisma.payment.findUnique({ where:{ bookingId }, include:{ submissions:true, refunds:{ include:{ statusHistory:true } }, statusHistory:true, booking:true } }); }
function assertNoSensitive(obj){ const s = JSON.stringify(obj ?? null); for (const k of ['SECRET_REF','SECRET_PROOF','SECRET_REASON','SECRET_PAYOUT']) assert.equal(s.includes(k), false, `leaked ${k}`); }
async function cleanup(){
  if (!canRun) return;
  const users = created.users;
  const bookings = created.bookings;
  const services = created.services;
  const methods = created.methods;
  try {
    await prisma.auditEvent.deleteMany({ where: { OR: [ { actorId: { in: users } }, { resourceId: { in: [...bookings, ...users, ...services, ...methods] } }, { resourceType: { in: ['Payment','PaymentSubmission','Refund','PaymentMethod','FinancePolicy','Route'] }, createdAt: { gte: new Date(Date.now() - 60*60*1000) } } ] } });
  } catch {}
  try { await prisma.paymentSubmission.deleteMany({ where: { payment: { bookingId: { in: bookings } } } }); } catch {}
  try { await prisma.refundStatusHistory.deleteMany({ where: { refund: { payment: { bookingId: { in: bookings } } } } }); } catch {}
  try { await prisma.refund.deleteMany({ where: { payment: { bookingId: { in: bookings } } } }); } catch {}
  try { await prisma.paymentStatusHistory.deleteMany({ where: { payment: { bookingId: { in: bookings } } } }); } catch {}
  try { await prisma.payment.deleteMany({ where: { bookingId: { in: bookings } } }); } catch {}
  try { await prisma.encounter.deleteMany({ where: { bookingId: { in: bookings } } }); } catch {}
  try { await prisma.bookingStatusHistory.deleteMany({ where: { bookingId: { in: bookings } } }); } catch {}
  try { await prisma.booking.deleteMany({ where: { id: { in: bookings } } }); } catch {}
  try { await prisma.service.deleteMany({ where: { id: { in: services } } }); } catch {}
  try { await prisma.paymentMethod.deleteMany({ where: { id: { in: methods } } }); } catch {}
  try { await prisma.session.deleteMany({ where: { userId: { in: users } } }); } catch {}
  try { await prisma.user.deleteMany({ where: { id: { in: users } } }); } catch {}
  try { await prisma.financePolicy.update({ where: { id: 'default' }, data: { refundApproverRoles: [] } }); } catch {}
}

describe('Phase 5 payment & financial E2E', { skip: !canRun && 'local DATABASE_URL required' }, () => {
  before(async () => {
    if (!canRun) return;
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    server = await app.listen(0).then(() => { const addr = app.getHttpServer().address(); return `http://127.0.0.1:${addr.port}`; });
    agent = request;
  });
  after(async () => { await cleanup(); await app?.close(); await prisma.$disconnect(); });

  it('1. booking create snapshots amount and creates pending payment + history; idempotent by booking', async () => {
    const customer = await createUser('CUSTOMER', 'cust1');
    const service = await createService('svc1', 250000);
    const scheduledAt = new Date(Date.now() + 24*3600*1000).toISOString();
    const t = await loginDirect(customer);
    const createdRes = await request('POST','/api/bookings',{ token:t.token, body:{ serviceId: service.id, scheduledAt, address:'Synthetic addr', notes:'Synthetic note' } });
    assert.equal(createdRes.status, 201);
    const bookingId = createdRes.body.id;
    created.bookings.push(bookingId);
    assert.equal(createdRes.body.priceSnapshotIdr, 250000);
    const payment = await paymentForBooking(bookingId);
    assert.ok(payment);
    assert.equal(payment.amountIdr, 250000);
    assert.equal(payment.currency, 'IDR');
    assert.equal(payment.status, 'PENDING');
    assert.ok(payment.statusHistory.some(h => h.toStatus === 'PENDING'));
    // duplicate creation blocked by unique bookingId
    await assert.rejects(() => prisma.payment.create({ data:{ bookingId, amountIdr: 1, currency:'IDR', status:'PENDING' } }));
  });

  it('2. customer submit manual payment (proof/reference) and cannot tamper amount/status/ownership', async () => {
    const customer = await createUser('CUSTOMER','cust2');
    const other = await createUser('CUSTOMER','cust2b');
    const service = await createService('svc2', 100000);
    const method = await createMethod('SYN_BANK_A','Transfer Sintetis A', true);
    const booking = await createBooking(customer, service, new Date(Date.now()+86400000));
    const payment = await prisma.payment.create({ data:{ bookingId: booking.id, amountIdr:100000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'TEST' } } } });
    const tCust = await loginDirect(customer);
    const tOther = await loginDirect(other);

    const bad = await request('POST', `/api/payments/${payment.id}/submissions`, { token: tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_1', proofReference:'SECRET_PROOF_1', amountIdr:1, status:'VERIFIED' } });
    assert.equal(bad.status, 400);

    const missingProof = await request('POST', `/api/payments/${payment.id}/submissions`, { token: tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_2' } });
    assert.equal(missingProof.status, 400);

    const ok = await request('POST', `/api/payments/${payment.id}/submissions`, { token: tCust.token, idempotencyKey:'idem-sub-1', body:{ methodId: method.id, reference:'SECRET_REF_3', proofReference:'SECRET_PROOF_3' } });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.amountIdr, 100000); // server snapshot
    assert.equal(ok.body.status, 'PENDING');
    assert.equal(ok.body.reference, 'SECRET_REF_3');

    const dupRef = await request('POST', `/api/payments/${payment.id}/submissions`, { token: tCust.token, idempotencyKey:'idem-sub-2', body:{ methodId: method.id, reference:'SECRET_REF_3', proofReference:'SECRET_PROOF_3B' } });
    assert.equal(dupRef.status, 409);

    const otherAccess = await request('POST', `/api/payments/${payment.id}/submissions`, { token: tOther.token, body:{ methodId: method.id, reference:'SECRET_REF_4', proofReference:'SECRET_PROOF_4' } });
    assert.equal(otherAccess.status, 403);
    const otherRead = await request('GET', `/api/payments/${payment.id}`, { token: tOther.token });
    assert.equal(otherRead.status, 403);
  });

  it('3. FAT verify/reject works; duplicate/concurrent verification blocked; audit has no proof/reference', async () => {
    const customer = await createUser('CUSTOMER','cust3');
    const fat = await createUser('FAT','fat3');
    const service = await createService('svc3', 120000);
    const method = await createMethod('SYN_BANK_B','Transfer Sintetis B', true);
    const booking = await createBooking(customer, service, new Date(Date.now()+86400000));
    const payment = await prisma.payment.create({ data:{ bookingId: booking.id, amountIdr:120000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'TEST' } } } });
    const tCust = await loginDirect(customer);
    const tFat = await loginDirect(fat);
    const sub = await request('POST', `/api/payments/${payment.id}/submissions`, { token:tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_VERIFY', proofReference:'SECRET_PROOF_VERIFY' } });
    assert.equal(sub.status, 201);

    const [v1, v2] = await Promise.all([
      request('POST', `/api/payments/submissions/${sub.body.id}/verify`, { token: tFat.token }),
      request('POST', `/api/payments/submissions/${sub.body.id}/verify`, { token: tFat.token }),
    ]);
    const statuses = [v1.status, v2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const after = await paymentForBooking(booking.id);
    assert.equal(after.status, 'VERIFIED');
    assert.ok(after.verifiedAt);
    assert.equal(after.submissions.filter(s=>s.status==='VERIFIED').length, 1);

    // reject after verified should fail
    const rejectAfter = await request('POST', `/api/payments/submissions/${sub.body.id}/reject`, { token: tFat.token, body:{ reason:'SECRET_REASON_LATE' } });
    assert.equal(rejectAfter.status, 409);

    const audits = await prisma.auditEvent.findMany({ where: { resourceType: { in: ['Payment','PaymentSubmission','Booking'] }, resourceId: { in: [payment.id, sub.body.id, booking.id] } } });
    const serialized = JSON.stringify(audits);
    for (const secret of ['SECRET_REF_VERIFY','SECRET_PROOF_VERIFY','SECRET_REASON_LATE']) {
      assert.equal(serialized.includes(secret), false, `audit leaked ${secret}`);
    }
  });

  it('4. unauthorized roles and IDOR are denied (ADMIN/SUPERADMIN/MANAGEMENT/FISIOTERAPIS boundaries)', async () => {
    const customer = await createUser('CUSTOMER','cust4');
    const admin = await createUser('ADMIN','admin4');
    const superadmin = await createUser('SUPERADMIN','sa4');
    const mgmt = await createUser('MANAGEMENT','mg4');
    const physio = await createUser('FISIOTERAPIS','phys4');
    const fat = await createUser('FAT','fat4');
    const service = await createService('svc4', 100000);
    const booking = await createBooking(customer, service, new Date(Date.now()+86400000));
    const payment = await prisma.payment.create({ data:{ bookingId: booking.id, amountIdr:100000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'TEST' } } } });
    const [ta,ts,tm,tp,tf,tc] = await Promise.all([loginDirect(admin),loginDirect(superadmin),loginDirect(mgmt),loginDirect(physio),loginDirect(fat),loginDirect(customer)]);

    // ADMIN/SUPERADMIN must not see methodId/reference filtered list or verify
    for (const t of [ta,ts]) {
      const filtered = await request('GET','/api/payments?methodId=00000000-0000-4000-8000-000000000000', { token:t.token });
      assert.equal(filtered.status, 403);
      const ref = await request('GET','/api/payments?reference=x', { token:t.token });
      assert.equal(ref.status, 403);
      const report = await request('GET','/api/payments/reports/summary', { token:t.token });
      assert.equal(report.status, 403);
    }
    // MANAGEMENT can see report only, not payments
    const mgReport = await request('GET','/api/payments/reports/summary', { token:tm.token });
    assert.equal(mgReport.status, 200);
    const mgList = await request('GET','/api/payments', { token:tm.token });
    assert.equal(mgList.status, 403);
    // physio denied
    const pList = await request('GET','/api/payments', { token:tp.token });
    assert.equal(pList.status, 403);
    // FAT can list and see details
    const fatList = await request('GET','/api/payments', { token:tf.token });
    assert.equal(fatList.status, 200);
    const fatDetail = await request('GET',`/api/payments/${payment.id}`, { token:tf.token });
    assert.equal(fatDetail.status, 200);
    assert.ok(Array.isArray(fatDetail.body.submissions));
    // customer can only see own
    const custList = await request('GET','/api/payments', { token:tc.token });
    assert.equal(custList.status, 200);
    assert.ok(custList.body.every(p => p.booking?.customerId === customer.id || p.bookingId === booking.id));
  });

  it('5. refund full/partial/boundary, approval policy fail-closed, and cannot refund beyond remaining', async () => {
    const customer = await createUser('CUSTOMER','cust5');
    const fat = await createUser('FAT','fat5');
    const fat2 = await createUser('FAT','fat5b');
    const service = await createService('svc5', 200000);
    const method = await createMethod('SYN_BANK_C','Transfer Sintetis C', false);
    const booking = await createBooking(customer, service, new Date(Date.now()+86400000));
    const payment = await prisma.payment.create({ data:{ bookingId: booking.id, amountIdr:200000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'TEST' } } } });
    const tCust = await loginDirect(customer);
    const tFat = await loginDirect(fat);
    const tFat2 = await loginDirect(fat2);
    // submit & verify
    const sub = await request('POST', `/api/payments/${payment.id}/submissions`, { token:tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_REFUND' } });
    assert.equal(sub.status, 201);
    const ver = await request('POST', `/api/payments/submissions/${sub.body.id}/verify`, { token:tFat.token });
    assert.equal(ver.status, 200);

    // request partial refund as FAT (so self-approval can be tested)
    const r1 = await request('POST', `/api/payments/${payment.id}/refunds`, { token:tFat.token, body:{ amountIdr: 50000, reason:'SECRET_REASON_REFUND' } });
    assert.equal(r1.status, 201);
    assert.equal(r1.body.status, 'REQUESTED');

    // approval without policy configured -> 403
    const approveNoPolicy = await request('POST', `/api/payments/refunds/${r1.body.id}/approve`, { token:tFat2.token });
    assert.equal(approveNoPolicy.status, 403);

    // configure policy (FAT) - BLOCKED decision noted, this is mechanism test
    const setPolicy = await request('PATCH', '/api/payments/finance-policy', { token:tFat.token, body:{ refundApproverRoles:['FAT'] } });
    assert.equal(setPolicy.status, 200);
    assert.equal(setPolicy.body.configured, true);

    // self-approval denied (requester == approver)
    const selfApprove = await request('POST', `/api/payments/refunds/${r1.body.id}/approve`, { token:tFat.token });
    assert.equal(selfApprove.status, 403);

    // other FAT can approve
    const approve = await request('POST', `/api/payments/refunds/${r1.body.id}/approve`, { token:tFat2.token });
    assert.equal(approve.status, 200);
    // process/complete
    const proc = await request('POST', `/api/payments/refunds/${r1.body.id}/process`, { token:tFat.token });
    assert.equal(proc.status, 200);
    const complete = await request('POST', `/api/payments/refunds/${r1.body.id}/complete`, { token:tFat.token, body:{ reference:'SECRET_PAYOUT_REF' } });
    assert.equal(complete.status, 200);
    const afterPartial = await paymentForBooking(booking.id);
    assert.equal(afterPartial.status, 'PARTIALLY_REFUNDED');

    // cannot refund beyond remaining
    const tooMuch = await request('POST', `/api/payments/${payment.id}/refunds`, { token:tFat.token, body:{ amountIdr: 200000 } });
    assert.equal(tooMuch.status, 409);

    // full remaining refund
    const r2 = await request('POST', `/api/payments/${payment.id}/refunds`, { token:tFat.token, body:{ amountIdr: 150000 } });
    assert.equal(r2.status, 201);
    await request('POST', `/api/payments/refunds/${r2.body.id}/approve`, { token:tFat2.token });
    await request('POST', `/api/payments/refunds/${r2.body.id}/process`, { token:tFat.token });
    const c2 = await request('POST', `/api/payments/refunds/${r2.body.id}/complete`, { token:tFat.token, body:{ reference:'SECRET_PAYOUT_REF2' } });
    assert.equal(c2.status, 200);
    const afterFull = await paymentForBooking(booking.id);
    assert.equal(afterFull.status, 'REFUNDED');

    // no extra refund after full
    const r3 = await request('POST', `/api/payments/${payment.id}/refunds`, { token:tFat.token, body:{ amountIdr: 1 } });
    assert.equal(r3.status, 409);

    // audit redaction
    const audits = await prisma.auditEvent.findMany({ where: { resourceType: { in: ['Refund','Payment','FinancePolicy'] } } , orderBy:{ createdAt:'desc' }, take: 200 });
    const serialized = JSON.stringify(audits.filter(a => String(a.resourceId) === r1.body.id || String(a.resourceId) === r2.body.id || String(a.resourceId) === payment.id));
    for (const secret of ['SECRET_REASON_REFUND','SECRET_PAYOUT_REF','SECRET_PAYOUT_REF2']) {
      assert.equal(serialized.includes(secret), false, `audit leaked ${secret}`);
    }
  });

  it('6. booking cancellation/payment consistency and reschedule does not change payment', async () => {
    const customer = await createUser('CUSTOMER','cust6');
    const fat = await createUser('FAT','fat6');
    const admin = await createUser('ADMIN','admin6');
    const service = await createService('svc6', 100000);
    const method = await createMethod('SYN_BANK_D','Transfer Sintetis D', false);
    const booking = await createBooking(customer, service, new Date(Date.now()+86400000), 'CONFIRMED');
    // create matching payment as booking create would
    const payment = await prisma.payment.create({ data:{ bookingId: booking.id, amountIdr:100000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'BOOKING_CREATED' } } } });
    const tCust = await loginDirect(customer);
    const tFat = await loginDirect(fat);
    const tAdmin = await loginDirect(admin);

    // reschedule should not change payment
    const r = await request('POST', `/api/bookings/${booking.id}/reschedule`, { token: tCust.token, body:{ scheduledAt: new Date(Date.now()+2*86400000).toISOString() } });
    assert.equal(r.status, 200);
    const paymentAfterReschedule = await paymentForBooking(booking.id);
    assert.equal(paymentAfterReschedule.status, 'PENDING');
    assert.equal(paymentAfterReschedule.amountIdr, 100000);

    // verify then cancel should be blocked until fully refunded
    const sub = await request('POST', `/api/payments/${payment.id}/submissions`, { token:tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_CANCEL' } });
    assert.equal(sub.status, 201);
    await request('POST', `/api/payments/submissions/${sub.body.id}/verify`, { token:tFat.token });
    const cancelBlocked = await request('POST', `/api/bookings/${booking.id}/cancel`, { token:tAdmin.token, body:{ reason:'synthetic' } });
    assert.equal(cancelBlocked.status, 409);

    // new booking: pending submission gets rejected on cancel and unpaid payment becomes CANCELLED
    const booking2 = await createBooking(customer, service, new Date(Date.now()+3*86400000), 'REQUESTED');
    const payment2 = await prisma.payment.create({ data:{ bookingId: booking2.id, amountIdr:100000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'BOOKING_CREATED' } } } });
    const sub2 = await request('POST', `/api/payments/${payment2.id}/submissions`, { token:tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_CANCEL2' } });
    assert.equal(sub2.status, 201);
    const cancelOk = await request('POST', `/api/bookings/${booking2.id}/cancel`, { token:tCust.token, body:{ reason:'ganti jadwal' } });
    assert.equal(cancelOk.status, 200);
    const p2 = await paymentForBooking(booking2.id);
    assert.equal(p2.status, 'CANCELLED');
    assert.ok(p2.cancelledAt);
    assert.equal(p2.submissions[0].status, 'REJECTED');
  });

  it('7. invalid status transitions and reporting aggregation are safe', async () => {
    const customer = await createUser('CUSTOMER','cust7');
    const fat = await createUser('FAT','fat7');
    const fat2 = await createUser('FAT','fat7b');
    const service = await createService('svc7', 100000);
    const method = await createMethod('SYN_BANK_E','Transfer Sintetis E', false);
    const b1 = await createBooking(customer, service, new Date(Date.now()+86400000));
    const b2 = await createBooking(customer, service, new Date(Date.now()+2*86400000));
    const p1 = await prisma.payment.create({ data:{ bookingId: b1.id, amountIdr:100000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'TEST' } } } });
    const p2 = await prisma.payment.create({ data:{ bookingId: b2.id, amountIdr:100000, currency:'IDR', status:'PENDING', statusHistory:{ create:{ fromStatus:null,toStatus:'PENDING',reason:'TEST' } } } });
    const tCust = await loginDirect(customer);
    const tFat = await loginDirect(fat);
    const tFat2 = await loginDirect(fat2);
    // verify p1
    const s1 = await request('POST', `/api/payments/${p1.id}/submissions`, { token:tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_REP1' } });
    await request('POST', `/api/payments/submissions/${s1.body.id}/verify`, { token:tFat.token });
    // reject p2 submission
    const s2 = await request('POST', `/api/payments/${p2.id}/submissions`, { token:tCust.token, body:{ methodId: method.id, reference:'SECRET_REF_REP2' } });
    await request('POST', `/api/payments/submissions/${s2.body.id}/reject`, { token:tFat.token, body:{ reason:'SECRET_REASON_REP' } });

    // invalid transition: verify already rejected submission
    const verifyRejected = await request('POST', `/api/payments/submissions/${s2.body.id}/verify`, { token:tFat.token });
    assert.equal(verifyRejected.status, 409);

    // reporting
    const report = await request('GET', '/api/payments/reports/summary', { token:tFat.token });
    assert.equal(report.status, 200);
    assert.equal(typeof report.body.paymentsCount, 'number');
    assert.equal(typeof report.body.verifiedPaidIdr, 'number');
    assert.equal(typeof report.body.refundedAmountIdr, 'number');
    assert.ok(Array.isArray(report.body.paymentsByStatus));
    assert.ok(Array.isArray(report.body.refundsByStatus));
    // verified amount includes p1 (100000) at least
    assert.ok(report.body.verifiedPaidIdr >= 100000);
    // rejected count includes p2
    assert.ok(report.body.rejectedCount >= 1);

    // ADMIN cannot read report
    const admin = await createUser('ADMIN','admin7');
    const tAdmin = await loginDirect(admin);
    const adminReport = await request('GET','/api/payments/reports/summary', { token:tAdmin.token });
    assert.equal(adminReport.status, 403);
  });

  it('8. regression: existing booking and clinical access boundaries still hold', async () => {
    const customer = await createUser('CUSTOMER','cust8');
    const physio = await createUser('FISIOTERAPIS','phys8');
    const fat = await createUser('FAT','fat8');
    const service = await createService('svc8', 90000);
    const tCust = await loginDirect(customer);
    const tPhysio = await loginDirect(physio);
    const tFat = await loginDirect(fat);

    const createRes = await request('POST','/api/bookings',{ token:tCust.token, body:{ serviceId: service.id, scheduledAt: new Date(Date.now()+86400000).toISOString(), address:'Synthetic addr' } });
    assert.equal(createRes.status, 201);
    created.bookings.push(createRes.body.id);

    // FAT cannot access clinical (Phase 4 boundary)
    const clinical = await request('GET','/api/encounters', { token:tFat.token });
    assert.equal(clinical.status, 403);

    // physio can list own bookings endpoint (no regression 500)
    const physBookings = await request('GET','/api/bookings', { token:tPhysio.token });
    assert.ok([200,403].includes(physBookings.status)); // depends on policy; must not 500
    assert.notEqual(physBookings.status, 500);
  });
});
