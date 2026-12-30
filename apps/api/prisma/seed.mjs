import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

function assertLocalDatabaseUrl(raw) {
  if (!raw) throw new Error('DATABASE_URL is required to run the seed.');
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(
      `Refusing to seed non-local database host: ${url.hostname}`,
    );
  }
}

assertLocalDatabaseUrl(process.env.DATABASE_URL);

const prisma = new PrismaClient();

const SYNTHETIC_IDS = {
  customer: '10000000-0000-4000-8000-000000000001',
  therapist: '10000000-0000-4000-8000-000000000002',
  admin: '10000000-0000-4000-8000-000000000003',
  service: '20000000-0000-4000-8000-000000000001',
  bookingRequested: '30000000-0000-4000-8000-000000000001',
  bookingCompleted: '30000000-0000-4000-8000-000000000002',
  session: '40000000-0000-4000-8000-000000000001',
  encounter: '50000000-0000-4000-8000-000000000001',
  payment: '60000000-0000-4000-8000-000000000001',
  paymentRequested: '60000000-0000-4000-8000-000000000002',
  paymentHistory: '61000000-0000-4000-8000-000000000001',
  paymentRequestedHistory: '61000000-0000-4000-8000-000000000002',
  auditEvent: '70000000-0000-4000-8000-000000000001',
};

async function seed() {
  const passwordHash = await argon2.hash('synthetic-local-only-password');
  const id = SYNTHETIC_IDS;

  const users = [
    {
      id: id.customer,
      email: 'synthetic.customer@example.test',
      phone: '+628000000001',
      fullName: 'SYNTHETIC Customer (Uji Lokal)',
      passwordHash,
      role: 'CUSTOMER',
      status: 'ACTIVE',
    },
    {
      id: id.therapist,
      email: 'synthetic.therapist@example.test',
      phone: '+628000000002',
      fullName: 'SYNTHETIC Therapist (Uji Lokal)',
      passwordHash,
      role: 'FISIOTERAPIS',
      status: 'ACTIVE',
    },
    {
      id: id.admin,
      email: 'synthetic.admin@example.test',
      phone: '+628000000003',
      fullName: 'SYNTHETIC Admin (Uji Lokal)',
      passwordHash,
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  ];

  for (const data of users) {
    await prisma.user.upsert({
      where: { id: data.id },
      update: data,
      create: data,
    });
  }

  const service = {
    id: id.service,
    name: 'SYNTHETIC Service (Dev Seed Only)',
    description:
      'Data sintetis pengembangan lokal; bukan katalog atau tarif yang disetujui.',
    durationMinutes: 60,
    // 0 intentionally avoids implying an approved tariff.
    priceIdr: 0,
    active: true,
  };
  await prisma.service.upsert({
    where: { id: service.id },
    update: service,
    create: service,
  });

  const bookings = [
    {
      id: id.bookingRequested,
      customerId: id.customer,
      therapistId: null,
      serviceId: id.service,
      scheduledAt: new Date('2030-01-15T08:00:00.000Z'),
      address: 'Alamat Sintetis Uji 1 (Bukan Alamat Pasien)',
      notes: 'SYNTHETIC seed only',
      status: 'REQUESTED',
      priceSnapshotIdr: 0,
      serviceNameSnapshot: service.name,
      serviceDurationMinutesSnapshot: service.durationMinutes,
      serviceDescriptionSnapshot: service.description,
    },
    {
      id: id.bookingCompleted,
      customerId: id.customer,
      therapistId: id.therapist,
      serviceId: id.service,
      scheduledAt: new Date('2030-01-16T09:00:00.000Z'),
      address: 'Alamat Sintetis Uji 2 (Bukan Alamat Pasien)',
      notes: 'SYNTHETIC seed only',
      status: 'COMPLETED',
      priceSnapshotIdr: 0,
      serviceNameSnapshot: service.name,
      serviceDurationMinutesSnapshot: service.durationMinutes,
      serviceDescriptionSnapshot: service.description,
    },
  ];
  for (const data of bookings) {
    await prisma.booking.upsert({
      where: { id: data.id },
      update: data,
      create: data,
    });
  }

  const session = {
    id: id.session,
    userId: id.customer,
    tokenHash: createHash('sha256')
      .update('synthetic-session-token-only')
      .digest('hex'),
    expiresAt: new Date('2030-01-23T00:00:00.000Z'),
  };
  await prisma.authSession.upsert({
    where: { id: session.id },
    update: session,
    create: session,
  });

  const encounter = {
    id: id.encounter,
    bookingId: id.bookingCompleted,
    customerId: id.customer,
    therapistId: id.therapist,
    status: 'COMPLETED',
    completedAt: new Date('2030-01-16T10:00:00.000Z'),
    assessment: 'SYNTHETIC PLACEHOLDER TEXT — NO CLINICAL MEANING',
    intervention: 'SYNTHETIC PLACEHOLDER TEXT — NO CLINICAL MEANING',
    response: null,
    followUp: null,
    signedAt: null,
  };
  await prisma.clinicalEncounter.upsert({
    where: { id: encounter.id },
    update: encounter,
    create: encounter,
  });

  const payment = {
    id: id.payment,
    bookingId: id.bookingCompleted,
    amountIdr: 0,
    status: 'PENDING',
    providerReference: 'SYNTHETIC-PAY-REF-001',
    paidAt: null,
  };
  await prisma.payment.upsert({
    where: { id: payment.id },
    update: payment,
    create: payment,
  });

  const paymentRequested = {
    amountIdr: 0,
    status: 'PENDING',
    providerReference: null,
    paidAt: null,
  };
  const seededRequestedPayment = await prisma.payment.upsert({
    where: { bookingId: id.bookingRequested },
    update: paymentRequested,
    create: {
      id: id.paymentRequested,
      bookingId: id.bookingRequested,
      ...paymentRequested,
    },
  });

  for (const history of [
    {
      id: id.paymentHistory,
      paymentId: id.payment,
      fromStatus: null,
      toStatus: 'PENDING',
      changedById: null,
      reason: 'SYNTHETIC_SEED',
    },
    {
      id: id.paymentRequestedHistory,
      paymentId: seededRequestedPayment.id,
      fromStatus: null,
      toStatus: 'PENDING',
      changedById: null,
      reason: 'SYNTHETIC_SEED',
    },
  ]) {
    const existingHistory = await prisma.paymentStatusHistory.findFirst({
      where: { paymentId: history.paymentId },
      select: { id: true },
    });
    if (!existingHistory) {
      await prisma.paymentStatusHistory.create({ data: history });
    }
  }

  const auditEvent = {
    id: id.auditEvent,
    actorId: id.admin,
    action: 'SYNTHETIC_SEED',
    resourceType: 'Booking',
    resourceId: id.bookingCompleted,
    metadata: { synthetic: true, purpose: 'local-development-only' },
  };
  await prisma.auditEvent.upsert({
    where: { id: auditEvent.id },
    update: auditEvent,
    create: auditEvent,
  });

  console.log(
    'Synthetic seed applied (local-only, idempotent, non-destructive).',
  );
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
