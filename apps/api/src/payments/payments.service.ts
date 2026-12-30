import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentStatus, Prisma, RefundStatus } from '@prisma/client';

import { AuditService } from '../auth/audit.service';
import { AuthPrincipal } from '../auth/auth.types';
import { AccessPolicy } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CompleteRefundDto,
  CreatePaymentDto,
  CreatePaymentMethodDto,
  CreateRefundDto,
  ListPaymentsQueryDto,
  ListRefundsQueryDto,
  PaymentReportQueryDto,
  RejectRefundDto,
  RejectSubmissionDto,
  SubmitPaymentDto,
  UpdateFinancePolicyDto,
  UpdatePaymentMethodDto,
} from './payments.dto';

const REFUNDABLE_PAYMENT_STATUSES: PaymentStatus[] = [
  'VERIFIED',
  'PAID',
  'PARTIALLY_REFUNDED',
];
const VERIFIED_TOTAL_STATUSES: PaymentStatus[] = [
  'VERIFIED',
  'PAID',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];
const OUTSTANDING_PAYMENT_STATUSES: PaymentStatus[] = ['PENDING', 'REJECTED'];
const REFUND_RESERVED_STATUSES: RefundStatus[] = [
  'REQUESTED',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
];
const REFUND_PENDING_STATUSES: RefundStatus[] = [
  'REQUESTED',
  'APPROVED',
  'PROCESSING',
];

const operationalSelect = Prisma.validator<Prisma.PaymentSelect>()({
  id: true,
  bookingId: true,
  amountIdr: true,
  currency: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  paidAt: true,
  verifiedAt: true,
  cancelledAt: true,
  booking: {
    select: {
      id: true,
      status: true,
      scheduledAt: true,
      serviceNameSnapshot: true,
    },
  },
});
type OperationalPayment = Prisma.PaymentGetPayload<{
  select: typeof operationalSelect;
}>;

const methodSummarySelect = Prisma.validator<Prisma.PaymentMethodSelect>()({
  id: true,
  code: true,
  name: true,
  requiresProof: true,
});
type MethodSummary = Prisma.PaymentMethodGetPayload<{
  select: typeof methodSummarySelect;
}>;

const paymentFullInclude = Prisma.validator<Prisma.PaymentInclude>()({
  booking: {
    select: {
      id: true,
      customerId: true,
      status: true,
      scheduledAt: true,
      serviceId: true,
      priceSnapshotIdr: true,
      serviceNameSnapshot: true,
      serviceDurationMinutesSnapshot: true,
    },
  },
  submissions: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { method: { select: methodSummarySelect } },
  },
  statusHistory: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  refunds: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      statusHistory: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  },
});
type FullPayment = Prisma.PaymentGetPayload<{
  include: typeof paymentFullInclude;
}>;

const refundFullInclude = Prisma.validator<Prisma.RefundInclude>()({
  payment: {
    select: {
      id: true,
      bookingId: true,
      amountIdr: true,
      currency: true,
      status: true,
      booking: {
        select: {
          id: true,
          customerId: true,
          status: true,
          scheduledAt: true,
          serviceNameSnapshot: true,
        },
      },
    },
  },
  statusHistory: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
});
type FullRefund = Prisma.RefundGetPayload<{
  include: typeof refundFullInclude;
}>;

const reportMethodSelect = Prisma.validator<Prisma.PaymentMethodSelect>()({
  id: true,
  code: true,
  name: true,
  instructions: true,
  requiresProof: true,
  active: true,
  sortOrder: true,
});

function normalizeOptionalText(value?: string | null): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeIdempotencyKey(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const key = raw.trim();
  if (
    key.length < 8 ||
    key.length > 128 ||
    !/^[A-Za-z0-9._:-]+$/.test(key)
  ) {
    throw new BadRequestException('Idempotency-Key tidak valid');
  }
  return key;
}

function requireReason(value: string, message: string): string {
  const text = (value ?? '').trim();
  if (text.length < 1 || text.length > 500) {
    throw new BadRequestException(message);
  }
  return text;
}

function requireReference(value: string, label: string): string {
  const text = (value ?? '').trim();
  if (
    text.length < 3 ||
    text.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(text)
  ) {
    throw new BadRequestException(`${label} tidak valid`);
  }
  return text;
}

function requireMethodName(value: string): string {
  const text = (value ?? '').trim();
  if (text.length < 2 || text.length > 120) {
    throw new BadRequestException('Nama metode pembayaran tidak valid');
  }
  return text;
}

function requireInstructions(value: string): string {
  const text = (value ?? '').trim();
  if (text.length < 1 || text.length > 2000) {
    throw new BadRequestException('Instruksi pembayaran tidak valid');
  }
  return text;
}

function parseDateRange(
  from?: string,
  to?: string,
): { gte?: Date; lte?: Date } | undefined {
  const gte = from ? new Date(from) : undefined;
  const lte = to ? new Date(to) : undefined;
  if (gte && Number.isNaN(gte.getTime())) {
    throw new BadRequestException('Tanggal mulai tidak valid');
  }
  if (lte && Number.isNaN(lte.getTime())) {
    throw new BadRequestException('Tanggal akhir tidak valid');
  }
  if (gte && lte && gte.getTime() > lte.getTime()) {
    throw new BadRequestException('Rentang tanggal tidak valid');
  }
  if (!gte && !lte) return undefined;
  return {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
  };
}

function prismaCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function p2002Text(error: unknown): string {
  try {
    return JSON.stringify((error as { meta?: unknown })?.meta ?? '');
  } catch {
    return '';
  }
}

function toOperationalPayment(p: OperationalPayment) {
  return {
    id: p.id,
    bookingId: p.bookingId,
    amountIdr: p.amountIdr,
    currency: p.currency,
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    paidAt: p.paidAt,
    verifiedAt: p.verifiedAt,
    cancelledAt: p.cancelledAt,
    booking: {
      id: p.booking.id,
      status: p.booking.status,
      scheduledAt: p.booking.scheduledAt,
      serviceNameSnapshot: p.booking.serviceNameSnapshot,
    },
  };
}

function toFatPayment(p: FullPayment) {
  return {
    id: p.id,
    bookingId: p.bookingId,
    amountIdr: p.amountIdr,
    currency: p.currency,
    status: p.status,
    providerReference: p.providerReference,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    paidAt: p.paidAt,
    verifiedAt: p.verifiedAt,
    cancelledAt: p.cancelledAt,
    booking: p.booking,
    submissions: p.submissions.map((s) => ({
      id: s.id,
      paymentId: s.paymentId,
      methodId: s.methodId,
      method: s.method,
      amountIdr: s.amountIdr,
      currency: s.currency,
      reference: s.reference,
      proofReference: s.proofReference,
      status: s.status,
      rejectionReason: s.rejectionReason,
      submittedById: s.submittedById,
      submittedAt: s.submittedAt,
      reviewedById: s.reviewedById,
      reviewedAt: s.reviewedAt,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    })),
    refunds: p.refunds.map((r) => ({
      id: r.id,
      paymentId: r.paymentId,
      amountIdr: r.amountIdr,
      currency: r.currency,
      status: r.status,
      reason: r.reason,
      rejectionReason: r.rejectionReason,
      reference: r.reference,
      requestedById: r.requestedById,
      decidedById: r.decidedById,
      processedById: r.processedById,
      completedById: r.completedById,
      decidedAt: r.decidedAt,
      processedAt: r.processedAt,
      completedAt: r.completedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      statusHistory: r.statusHistory.map((h) => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        changedById: h.changedById,
        reason: h.reason,
        createdAt: h.createdAt,
      })),
    })),
    statusHistory: p.statusHistory.map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      changedById: h.changedById,
      reason: h.reason,
      createdAt: h.createdAt,
    })),
  };
}

function toCustomerPayment(p: FullPayment) {
  return {
    id: p.id,
    bookingId: p.bookingId,
    amountIdr: p.amountIdr,
    currency: p.currency,
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    paidAt: p.paidAt,
    verifiedAt: p.verifiedAt,
    cancelledAt: p.cancelledAt,
    booking: {
      id: p.booking.id,
      status: p.booking.status,
      scheduledAt: p.booking.scheduledAt,
      serviceNameSnapshot: p.booking.serviceNameSnapshot,
      serviceDurationMinutesSnapshot: p.booking.serviceDurationMinutesSnapshot,
      priceSnapshotIdr: p.booking.priceSnapshotIdr,
    },
    submissions: p.submissions.map((s) => ({
      id: s.id,
      methodId: s.methodId,
      method: s.method,
      amountIdr: s.amountIdr,
      currency: s.currency,
      reference: s.reference,
      proofReference: s.proofReference,
      status: s.status,
      rejectionReason: s.rejectionReason,
      submittedAt: s.submittedAt,
      reviewedAt: s.reviewedAt,
      createdAt: s.createdAt,
    })),
    refunds: p.refunds.map((r) => ({
      id: r.id,
      paymentId: r.paymentId,
      amountIdr: r.amountIdr,
      currency: r.currency,
      status: r.status,
      reason: r.reason,
      rejectionReason: r.rejectionReason,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      decidedAt: r.decidedAt,
      processedAt: r.processedAt,
      completedAt: r.completedAt,
      statusHistory: r.statusHistory.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        createdAt: h.createdAt,
      })),
    })),
    statusHistory: p.statusHistory.map((h) => ({
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      createdAt: h.createdAt,
    })),
  };
}

function toFatRefund(r: FullRefund) {
  return {
    id: r.id,
    paymentId: r.paymentId,
    amountIdr: r.amountIdr,
    currency: r.currency,
    status: r.status,
    reason: r.reason,
    rejectionReason: r.rejectionReason,
    reference: r.reference,
    requestedById: r.requestedById,
    decidedById: r.decidedById,
    processedById: r.processedById,
    completedById: r.completedById,
    decidedAt: r.decidedAt,
    processedAt: r.processedAt,
    completedAt: r.completedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    statusHistory: r.statusHistory.map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      changedById: h.changedById,
      reason: h.reason,
      createdAt: h.createdAt,
    })),
    payment: {
      id: r.payment.id,
      bookingId: r.payment.bookingId,
      amountIdr: r.payment.amountIdr,
      currency: r.payment.currency,
      status: r.payment.status,
      booking: {
        id: r.payment.booking.id,
        customerId: r.payment.booking.customerId,
        status: r.payment.booking.status,
        scheduledAt: r.payment.booking.scheduledAt,
        serviceNameSnapshot: r.payment.booking.serviceNameSnapshot,
      },
    },
  };
}

function toCustomerRefund(r: FullRefund) {
  return {
    id: r.id,
    paymentId: r.paymentId,
    amountIdr: r.amountIdr,
    currency: r.currency,
    status: r.status,
    reason: r.reason,
    rejectionReason: r.rejectionReason,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    decidedAt: r.decidedAt,
    processedAt: r.processedAt,
    completedAt: r.completedAt,
    statusHistory: r.statusHistory.map((h) => ({
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      createdAt: h.createdAt,
    })),
  };
}

@Injectable()
export class PaymentsService {
  constructor(
    private db: PrismaService,
    private policy: AccessPolicy,
    private audit: AuditService,
  ) {}

  private async lockBooking(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private async lockPayment(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private async lockSubmission(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "PaymentSubmission" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private async lockRefund(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "Refund" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  async listMethods(actor: AuthPrincipal) {
    await this.policy.assertPaymentMethodRead(actor);
    const where = actor.role === 'FAT' ? {} : { active: true };
    const methods = await this.db.paymentMethod.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: reportMethodSelect,
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'PAYMENT_METHODS_READ',
      resourceType: 'PaymentMethod',
      metadata: {
        scope: actor.role === 'FAT' ? 'ALL' : 'ACTIVE',
        count: methods.length,
      },
    });
    return methods;
  }

  async createMethod(actor: AuthPrincipal, dto: CreatePaymentMethodDto) {
    await this.policy.assertPaymentMethodManage(actor);
    const code = dto.code.trim().toUpperCase();
    const name = requireMethodName(dto.name);
    const instructions = requireInstructions(dto.instructions);
    try {
      return await this.db.$transaction(async (tx) => {
        const method = await tx.paymentMethod.create({
          data: {
            code,
            name,
            instructions,
            requiresProof: dto.requiresProof ?? true,
            active: dto.active ?? true,
            sortOrder: dto.sortOrder ?? 0,
          },
        });
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'PAYMENT_METHOD_CREATED',
            resourceType: 'PaymentMethod',
            resourceId: method.id,
            metadata: {
              code: method.code,
              active: method.active,
              requiresProof: method.requiresProof,
            },
          },
          tx,
        );
        return method;
      });
    } catch (error) {
      if (prismaCode(error) === 'P2002') {
        throw new ConflictException('Kode metode pembayaran sudah ada');
      }
      throw error;
    }
  }

  async updateMethod(
    actor: AuthPrincipal,
    id: string,
    dto: UpdatePaymentMethodDto,
  ) {
    await this.policy.assertPaymentMethodManage(actor, id);
    const existing = await this.db.paymentMethod.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Metode pembayaran tidak ditemukan');
    const data: Prisma.PaymentMethodUpdateInput = {};
    if (dto.name !== undefined) data.name = requireMethodName(dto.name);
    if (dto.instructions !== undefined) {
      data.instructions = requireInstructions(dto.instructions);
    }
    if (dto.requiresProof !== undefined) data.requiresProof = dto.requiresProof;
    if (dto.active !== undefined) data.active = dto.active;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    return this.db.$transaction(async (tx) => {
      const updated = await tx.paymentMethod.update({
        where: { id },
        data,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'PAYMENT_METHOD_UPDATED',
          resourceType: 'PaymentMethod',
          resourceId: id,
          metadata: {
            code: updated.code,
            active: updated.active,
            requiresProof: updated.requiresProof,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async getFinancePolicy(actor: AuthPrincipal) {
    await this.policy.assertFinancePolicyManage(actor, 'read');
    const policy = await this.db.financePolicy.findUnique({
      where: { id: 'default' },
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'FINANCE_POLICY_READ',
      resourceType: 'FinancePolicy',
      resourceId: 'default',
      metadata: { configured: Boolean(policy) },
    });
    return {
      configured: Boolean(policy),
      refundApproverRoles: policy?.refundApproverRoles ?? [],
      updatedAt: policy?.updatedAt ?? null,
    };
  }

  async updateFinancePolicy(
    actor: AuthPrincipal,
    dto: UpdateFinancePolicyDto,
  ) {
    await this.policy.assertFinancePolicyManage(actor, 'write');
    const roles = [...new Set(dto.refundApproverRoles)];
    return this.db.$transaction(async (tx) => {
      const policy = await tx.financePolicy.upsert({
        where: { id: 'default' },
        create: { id: 'default', refundApproverRoles: roles },
        update: { refundApproverRoles: roles },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'FINANCE_POLICY_UPDATED',
          resourceType: 'FinancePolicy',
          resourceId: 'default',
          metadata: {
            configured: true,
            refundApproverRoleCount: policy.refundApproverRoles.length,
          },
        },
        tx,
      );
      return {
        configured: true,
        refundApproverRoles: policy.refundApproverRoles,
        updatedAt: policy.updatedAt,
      };
    });
  }

  async create(
    actor: AuthPrincipal,
    dto: CreatePaymentDto,
    rawIdempotencyKey?: string,
  ) {
    const key = normalizeIdempotencyKey(rawIdempotencyKey);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockBooking(tx, dto.bookingId);
        const booking = await tx.booking.findUnique({
          where: { id: dto.bookingId },
          select: {
            id: true,
            customerId: true,
            status: true,
            priceSnapshotIdr: true,
          },
        });
        if (!booking) throw new NotFoundException('Booking tidak ditemukan');
        await this.policy.assertPaymentCreate(actor, booking);
        if (key) {
          const existingByKey = await tx.payment.findUnique({
            where: { idempotencyKey: key },
          });
          if (existingByKey) {
            if (existingByKey.bookingId !== booking.id) {
              throw new ConflictException(
                'Idempotency-Key sudah digunakan untuk permintaan berbeda',
              );
            }
            return existingByKey;
          }
        }
        const existing = await tx.payment.findUnique({
          where: { bookingId: booking.id },
        });
        if (existing) {
          throw new ConflictException('Pembayaran untuk booking ini sudah ada');
        }
        if (booking.status === 'CANCELLED') {
          throw new ConflictException('Booking sudah dibatalkan');
        }
        const payment = await tx.payment.create({
          data: {
            bookingId: booking.id,
            amountIdr: booking.priceSnapshotIdr,
            currency: 'IDR',
            status: 'PENDING',
            idempotencyKey: key,
          },
        });
        await tx.paymentStatusHistory.create({
          data: {
            paymentId: payment.id,
            fromStatus: null,
            toStatus: 'PENDING',
            changedById: actor.id,
            reason: 'PAYMENT_CREATED',
          },
        });
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'PAYMENT_CREATED',
            resourceType: 'Payment',
            resourceId: payment.id,
            metadata: {
              bookingId: booking.id,
              currency: payment.currency,
              status: payment.status,
            },
          },
          tx,
        );
        return payment;
      });
    } catch (error) {
      if (prismaCode(error) === 'P2002') {
        const detail = p2002Text(error);
        throw new ConflictException(
          detail.includes('idempotencyKey')
            ? 'Idempotency-Key sudah digunakan'
            : 'Pembayaran untuk booking ini sudah ada',
        );
      }
      throw error;
    }
  }

  async list(actor: AuthPrincipal, query: ListPaymentsQueryDto) {
    await this.policy.assertPaymentList(
      actor,
      Boolean(query.methodId || query.reference),
    );
    const createdAt = parseDateRange(query.from, query.to);
    const and: Prisma.PaymentWhereInput[] = [];
    if (query.methodId) {
      and.push({ submissions: { some: { methodId: query.methodId } } });
    }
    if (query.reference !== undefined) {
      const reference = query.reference.trim();
      if (!reference) {
        throw new BadRequestException('Referensi pencarian tidak valid');
      }
      and.push({
        OR: [
          { providerReference: { equals: reference, mode: 'insensitive' } },
          {
            submissions: {
              some: {
                reference: { contains: reference, mode: 'insensitive' },
              },
            },
          },
        ],
      });
    }
    const common: Prisma.PaymentWhereInput = {
      ...(createdAt ? { createdAt } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const take = query.limit ?? 50;
    const filtered = Boolean(
      query.status ||
        query.from ||
        query.to ||
        query.methodId ||
        query.reference,
    );

    if (actor.role === 'CUSTOMER') {
      const rows = await this.db.payment.findMany({
        where: { ...common, booking: { customerId: actor.id } },
        include: paymentFullInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
      });
      await this.audit.record({
        actorId: actor.id,
        action: 'PAYMENT_LISTED',
        resourceType: 'Payment',
        metadata: { scope: 'OWN', count: rows.length, filtered },
      });
      return rows.map(toCustomerPayment);
    }

    if (actor.role === 'FAT') {
      const rows = await this.db.payment.findMany({
        where: common,
        include: paymentFullInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
      });
      await this.audit.record({
        actorId: actor.id,
        action: 'PAYMENT_LISTED',
        resourceType: 'Payment',
        metadata: { scope: 'FINANCIAL', count: rows.length, filtered },
      });
      return rows.map(toFatPayment);
    }

    const rows = await this.db.payment.findMany({
      where: common,
      select: operationalSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'PAYMENT_LISTED',
      resourceType: 'Payment',
      metadata: { scope: 'OPERATIONAL', count: rows.length, filtered },
    });
    return rows.map(toOperationalPayment);
  }

  async getOne(actor: AuthPrincipal, id: string) {
    if (actor.role === 'ADMIN' || actor.role === 'SUPERADMIN') {
      const payment = await this.db.payment.findUnique({
        where: { id },
        select: operationalSelect,
      });
      if (!payment) throw new NotFoundException('Pembayaran tidak ditemukan');
      await this.policy.assertPaymentRead(actor, payment);
      await this.audit.record({
        actorId: actor.id,
        action: 'PAYMENT_READ',
        resourceType: 'Payment',
        resourceId: payment.id,
        metadata: { scope: 'OPERATIONAL' },
      });
      return toOperationalPayment(payment);
    }

    const payment = await this.db.payment.findUnique({
      where: { id },
      include: paymentFullInclude,
    });
    if (!payment) throw new NotFoundException('Pembayaran tidak ditemukan');
    await this.policy.assertPaymentRead(actor, payment);
    await this.audit.record({
      actorId: actor.id,
      action: 'PAYMENT_READ',
      resourceType: 'Payment',
      resourceId: payment.id,
      metadata: { scope: actor.role === 'FAT' ? 'FINANCIAL' : 'OWN' },
    });
    return actor.role === 'FAT'
      ? toFatPayment(payment)
      : toCustomerPayment(payment);
  }

  async submit(
    actor: AuthPrincipal,
    paymentId: string,
    dto: SubmitPaymentDto,
    rawIdempotencyKey?: string,
  ) {
    const key = normalizeIdempotencyKey(rawIdempotencyKey);
    const reference = requireReference(dto.reference, 'Referensi pembayaran');
    const proofReference = normalizeOptionalText(dto.proofReference);
    if (proofReference && proofReference.length > 500) {
      throw new BadRequestException('Bukti pembayaran terlalu panjang');
    }
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockPayment(tx, paymentId);
        const payment = await tx.payment.findUnique({
          where: { id: paymentId },
          include: {
            booking: {
              select: { id: true, customerId: true, status: true },
            },
          },
        });
        if (!payment) {
          throw new NotFoundException('Pembayaran tidak ditemukan');
        }
        await this.policy.assertPaymentSubmissionCreate(actor, payment);
        if (key) {
          const existing = await tx.paymentSubmission.findUnique({
            where: {
              paymentId_idempotencyKey: { paymentId, idempotencyKey: key },
            },
            include: { method: { select: methodSummarySelect } },
          });
          if (existing) {
            if (
              existing.methodId !== dto.methodId ||
              existing.reference !== reference ||
              (existing.proofReference ?? null) !== proofReference
            ) {
              throw new ConflictException(
                'Idempotency-Key sudah digunakan untuk permintaan berbeda',
              );
            }
            return existing;
          }
        }
        if (payment.status !== 'PENDING' && payment.status !== 'REJECTED') {
          throw new ConflictException(
            'Status pembayaran tidak mengizinkan pengajuan',
          );
        }
        if (payment.booking.status === 'CANCELLED') {
          throw new ConflictException('Booking sudah dibatalkan');
        }
        const pending = await tx.paymentSubmission.findFirst({
          where: { paymentId, status: 'PENDING' },
          select: { id: true },
        });
        if (pending) {
          throw new ConflictException(
            'Masih ada pengajuan pembayaran yang menunggu verifikasi',
          );
        }
        const method = await tx.paymentMethod.findUnique({
          where: { id: dto.methodId },
        });
        if (!method || !method.active) {
          throw new BadRequestException('Metode pembayaran tidak tersedia');
        }
        if (method.requiresProof && !proofReference) {
          throw new BadRequestException(
            'Bukti pembayaran wajib diisi untuk metode ini',
          );
        }
        const duplicateRef = await tx.paymentSubmission.findUnique({
          where: {
            methodId_reference: { methodId: method.id, reference },
          },
          select: { id: true },
        });
        if (duplicateRef) {
          throw new ConflictException(
            'Referensi pembayaran sudah digunakan',
          );
        }
        const previousStatus = payment.status;
        const submission = await tx.paymentSubmission.create({
          data: {
            paymentId,
            methodId: method.id,
            amountIdr: payment.amountIdr,
            currency: payment.currency,
            reference,
            proofReference,
            status: 'PENDING',
            idempotencyKey: key,
            submittedById: actor.id,
            submittedAt: new Date(),
          },
        });
        if (payment.status === 'REJECTED') {
          await tx.payment.update({
            where: { id: paymentId },
            data: { status: 'PENDING' },
          });
          await tx.paymentStatusHistory.create({
            data: {
              paymentId,
              fromStatus: 'REJECTED',
              toStatus: 'PENDING',
              changedById: actor.id,
              reason: 'PAYMENT_RESUBMITTED',
            },
          });
        }
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'PAYMENT_SUBMITTED',
            resourceType: 'PaymentSubmission',
            resourceId: submission.id,
            metadata: {
              paymentId,
              submissionId: submission.id,
              methodId: method.id,
              fromStatus: previousStatus,
              toStatus: 'PENDING',
              evidenceProvided: Boolean(proofReference),
            },
          },
          tx,
        );
        const methodView: MethodSummary = {
          id: method.id,
          code: method.code,
          name: method.name,
          requiresProof: method.requiresProof,
        };
        return { ...submission, method: methodView };
      });
    } catch (error) {
      if (prismaCode(error) === 'P2002') {
        const detail = p2002Text(error);
        if (detail.includes('reference')) {
          throw new ConflictException(
            'Referensi pembayaran sudah digunakan',
          );
        }
        if (detail.includes('idempotencyKey')) {
          throw new ConflictException(
            'Idempotency-Key sudah digunakan untuk permintaan berbeda',
          );
        }
        throw new ConflictException(
          'Masih ada pengajuan pembayaran yang menunggu verifikasi',
        );
      }
      throw error;
    }
  }

  async verifySubmission(actor: AuthPrincipal, submissionId: string) {
    const pre = await this.db.paymentSubmission.findUnique({
      where: { id: submissionId },
      select: { paymentId: true },
    });
    if (!pre) throw new NotFoundException('Pengajuan pembayaran tidak ditemukan');
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, pre.paymentId);
      await this.lockSubmission(tx, submissionId);
      const submission = await tx.paymentSubmission.findUnique({
        where: { id: submissionId },
        include: {
          payment: {
            include: {
              booking: { select: { id: true, customerId: true, status: true } },
            },
          },
        },
      });
      if (!submission) {
        throw new NotFoundException('Pengajuan pembayaran tidak ditemukan');
      }
      await this.policy.assertSubmissionReview(actor, submissionId);
      if (submission.status !== 'PENDING') {
        throw new ConflictException('Pengajuan pembayaran sudah diproses');
      }
      const payment = submission.payment;
      if (payment.status !== 'PENDING') {
        throw new ConflictException(
          'Status pembayaran tidak mengizinkan verifikasi',
        );
      }
      if (payment.booking.status === 'CANCELLED') {
        throw new ConflictException('Booking sudah dibatalkan');
      }
      const now = new Date();
      const updated = await tx.paymentSubmission.update({
        where: { id: submissionId },
        data: {
          status: 'VERIFIED',
          reviewedById: actor.id,
          reviewedAt: now,
          rejectionReason: null,
        },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'VERIFIED', paidAt: now, verifiedAt: now },
      });
      await tx.paymentStatusHistory.create({
        data: {
          paymentId: payment.id,
          fromStatus: payment.status,
          toStatus: 'VERIFIED',
          changedById: actor.id,
          reason: 'PAYMENT_VERIFIED',
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'PAYMENT_VERIFIED',
          resourceType: 'PaymentSubmission',
          resourceId: submissionId,
          metadata: {
            paymentId: payment.id,
            submissionId,
            methodId: submission.methodId,
            fromStatus: payment.status,
            toStatus: 'VERIFIED',
          },
        },
        tx,
      );
      return updated;
    });
  }

  async rejectSubmission(
    actor: AuthPrincipal,
    submissionId: string,
    dto: RejectSubmissionDto,
  ) {
    const reason = requireReason(
      dto.reason,
      'Alasan penolakan wajib diisi (maksimal 500 karakter)',
    );
    const pre = await this.db.paymentSubmission.findUnique({
      where: { id: submissionId },
      select: { paymentId: true },
    });
    if (!pre) throw new NotFoundException('Pengajuan pembayaran tidak ditemukan');
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, pre.paymentId);
      await this.lockSubmission(tx, submissionId);
      const submission = await tx.paymentSubmission.findUnique({
        where: { id: submissionId },
        include: {
          payment: {
            include: {
              booking: { select: { id: true, customerId: true, status: true } },
            },
          },
        },
      });
      if (!submission) {
        throw new NotFoundException('Pengajuan pembayaran tidak ditemukan');
      }
      await this.policy.assertSubmissionReview(actor, submissionId);
      if (submission.status !== 'PENDING') {
        throw new ConflictException('Pengajuan pembayaran sudah diproses');
      }
      const payment = submission.payment;
      if (payment.status !== 'PENDING') {
        throw new ConflictException(
          'Status pembayaran tidak mengizinkan penolakan',
        );
      }
      if (payment.booking.status === 'CANCELLED') {
        throw new ConflictException('Booking sudah dibatalkan');
      }
      const now = new Date();
      const updated = await tx.paymentSubmission.update({
        where: { id: submissionId },
        data: {
          status: 'REJECTED',
          rejectionReason: reason,
          reviewedById: actor.id,
          reviewedAt: now,
        },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'REJECTED' },
      });
      await tx.paymentStatusHistory.create({
        data: {
          paymentId: payment.id,
          fromStatus: payment.status,
          toStatus: 'REJECTED',
          changedById: actor.id,
          reason: 'PAYMENT_REJECTED',
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'PAYMENT_REJECTED',
          resourceType: 'PaymentSubmission',
          resourceId: submissionId,
          metadata: {
            paymentId: payment.id,
            submissionId,
            methodId: submission.methodId,
            fromStatus: payment.status,
            toStatus: 'REJECTED',
            hasReason: true,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async createRefund(
    actor: AuthPrincipal,
    paymentId: string,
    dto: CreateRefundDto,
  ) {
    const reason = normalizeOptionalText(dto.reason);
    if (reason && reason.length > 500) {
      throw new BadRequestException('Alasan refund terlalu panjang');
    }
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, paymentId);
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { booking: { select: { customerId: true } } },
      });
      if (!payment) throw new NotFoundException('Pembayaran tidak ditemukan');
      await this.policy.assertRefundCreate(actor, payment);
      if (!REFUNDABLE_PAYMENT_STATUSES.includes(payment.status)) {
        throw new ConflictException(
          'Pembayaran tidak dapat direfund pada status saat ini',
        );
      }
      const reserved = await tx.refund.aggregate({
        where: {
          paymentId,
          status: { in: REFUND_RESERVED_STATUSES },
        },
        _sum: { amountIdr: true },
      });
      const remaining =
        payment.amountIdr - (reserved._sum.amountIdr ?? 0);
      if (dto.amountIdr > remaining) {
        throw new ConflictException(
          'Nominal refund melebihi sisa yang dapat dikembalikan',
        );
      }
      const refund = await tx.refund.create({
        data: {
          paymentId,
          amountIdr: dto.amountIdr,
          currency: payment.currency,
          status: 'REQUESTED',
          reason,
          requestedById: actor.id,
        },
      });
      await tx.refundStatusHistory.create({
        data: {
          refundId: refund.id,
          fromStatus: null,
          toStatus: 'REQUESTED',
          changedById: actor.id,
          reason: 'REFUND_REQUESTED',
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'REFUND_REQUESTED',
          resourceType: 'Refund',
          resourceId: refund.id,
          metadata: {
            refundId: refund.id,
            paymentId,
            fromStatus: null,
            toStatus: 'REQUESTED',
            hasReason: Boolean(reason),
          },
        },
        tx,
      );
      return refund;
    });
  }

  async listRefunds(actor: AuthPrincipal, query: ListRefundsQueryDto) {
    await this.policy.assertRefundList(actor);
    const createdAt = parseDateRange(query.from, query.to);
    const common: Prisma.RefundWhereInput = {
      ...(createdAt ? { createdAt } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const where: Prisma.RefundWhereInput =
      actor.role === 'CUSTOMER'
        ? {
            ...common,
            payment: { booking: { customerId: actor.id } },
          }
        : common;
    const rows = await this.db.refund.findMany({
      where,
      include: refundFullInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit ?? 50,
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'REFUND_LISTED',
      resourceType: 'Refund',
      metadata: {
        scope: actor.role === 'FAT' ? 'FINANCIAL' : 'OWN',
        count: rows.length,
        filtered: Boolean(query.status || query.from || query.to),
      },
    });
    return actor.role === 'FAT'
      ? rows.map(toFatRefund)
      : rows.map(toCustomerRefund);
  }

  async getRefund(actor: AuthPrincipal, id: string) {
    const refund = await this.db.refund.findUnique({
      where: { id },
      include: refundFullInclude,
    });
    if (!refund) throw new NotFoundException('Refund tidak ditemukan');
    await this.policy.assertRefundRead(actor, refund);
    await this.audit.record({
      actorId: actor.id,
      action: 'REFUND_READ',
      resourceType: 'Refund',
      resourceId: refund.id,
      metadata: { scope: actor.role === 'FAT' ? 'FINANCIAL' : 'OWN' },
    });
    return actor.role === 'FAT'
      ? toFatRefund(refund)
      : toCustomerRefund(refund);
  }

  private async loadRefundForUpdate(
    tx: Prisma.TransactionClient,
    id: string,
  ) {
    const refund = await tx.refund.findUnique({
      where: { id },
      include: {
        payment: {
          include: { booking: { select: { customerId: true } } },
        },
      },
    });
    if (!refund) throw new NotFoundException('Refund tidak ditemukan');
    return refund;
  }

  private async refundPrePaymentId(id: string): Promise<string> {
    const pre = await this.db.refund.findUnique({
      where: { id },
      select: { paymentId: true },
    });
    if (!pre) throw new NotFoundException('Refund tidak ditemukan');
    return pre.paymentId;
  }

  async approveRefund(actor: AuthPrincipal, id: string) {
    const paymentId = await this.refundPrePaymentId(id);
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, paymentId);
      await this.lockRefund(tx, id);
      const refund = await this.loadRefundForUpdate(tx, id);
      const policy = await tx.financePolicy.findUnique({
        where: { id: 'default' },
      });
      await this.policy.assertRefundApprover(
        actor,
        refund,
        policy?.refundApproverRoles ?? [],
      );
      if (refund.status !== 'REQUESTED') {
        throw new ConflictException('Status refund tidak dapat disetujui');
      }
      const now = new Date();
      const updated = await tx.refund.update({
        where: { id },
        data: {
          status: 'APPROVED',
          decidedById: actor.id,
          decidedAt: now,
        },
      });
      await tx.refundStatusHistory.create({
        data: {
          refundId: id,
          fromStatus: 'REQUESTED',
          toStatus: 'APPROVED',
          changedById: actor.id,
          reason: 'REFUND_APPROVED',
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'REFUND_APPROVED',
          resourceType: 'Refund',
          resourceId: id,
          metadata: {
            refundId: id,
            paymentId: refund.paymentId,
            fromStatus: 'REQUESTED',
            toStatus: 'APPROVED',
          },
        },
        tx,
      );
      return updated;
    });
  }

  async rejectRefund(actor: AuthPrincipal, id: string, dto: RejectRefundDto) {
    const reason = requireReason(
      dto.reason,
      'Alasan penolakan refund wajib diisi (maksimal 500 karakter)',
    );
    const paymentId = await this.refundPrePaymentId(id);
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, paymentId);
      await this.lockRefund(tx, id);
      const refund = await this.loadRefundForUpdate(tx, id);
      const policy = await tx.financePolicy.findUnique({
        where: { id: 'default' },
      });
      await this.policy.assertRefundApprover(
        actor,
        refund,
        policy?.refundApproverRoles ?? [],
      );
      if (refund.status !== 'REQUESTED') {
        throw new ConflictException('Status refund tidak dapat ditolak');
      }
      const now = new Date();
      const updated = await tx.refund.update({
        where: { id },
        data: {
          status: 'REJECTED',
          decidedById: actor.id,
          decidedAt: now,
          rejectionReason: reason,
        },
      });
      await tx.refundStatusHistory.create({
        data: {
          refundId: id,
          fromStatus: 'REQUESTED',
          toStatus: 'REJECTED',
          changedById: actor.id,
          reason: 'REFUND_REJECTED',
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'REFUND_REJECTED',
          resourceType: 'Refund',
          resourceId: id,
          metadata: {
            refundId: id,
            paymentId: refund.paymentId,
            fromStatus: 'REQUESTED',
            toStatus: 'REJECTED',
            hasReason: true,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async processRefund(actor: AuthPrincipal, id: string) {
    await this.policy.assertRefundProcessor(actor, id);
    const paymentId = await this.refundPrePaymentId(id);
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, paymentId);
      await this.lockRefund(tx, id);
      const refund = await this.loadRefundForUpdate(tx, id);
      if (refund.status !== 'APPROVED') {
        throw new ConflictException('Status refund tidak dapat diproses');
      }
      const now = new Date();
      const updated = await tx.refund.update({
        where: { id },
        data: {
          status: 'PROCESSING',
          processedById: actor.id,
          processedAt: now,
        },
      });
      await tx.refundStatusHistory.create({
        data: {
          refundId: id,
          fromStatus: 'APPROVED',
          toStatus: 'PROCESSING',
          changedById: actor.id,
          reason: 'REFUND_PROCESSING',
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'REFUND_PROCESSING',
          resourceType: 'Refund',
          resourceId: id,
          metadata: {
            refundId: id,
            paymentId: refund.paymentId,
            fromStatus: 'APPROVED',
            toStatus: 'PROCESSING',
          },
        },
        tx,
      );
      return updated;
    });
  }

  async completeRefund(
    actor: AuthPrincipal,
    id: string,
    dto: CompleteRefundDto,
  ) {
    await this.policy.assertRefundProcessor(actor, id);
    const reference = requireReference(
      dto.reference,
      'Referensi penyelesaian refund',
    );
    const paymentId = await this.refundPrePaymentId(id);
    return this.db.$transaction(async (tx) => {
      await this.lockPayment(tx, paymentId);
      await this.lockRefund(tx, id);
      const refund = await this.loadRefundForUpdate(tx, id);
      if (refund.status !== 'PROCESSING') {
        throw new ConflictException('Status refund tidak dapat diselesaikan');
      }
      const now = new Date();
      const updated = await tx.refund.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          completedById: actor.id,
          completedAt: now,
          reference,
        },
      });
      await tx.refundStatusHistory.create({
        data: {
          refundId: id,
          fromStatus: 'PROCESSING',
          toStatus: 'COMPLETED',
          changedById: actor.id,
          reason: 'REFUND_COMPLETED',
        },
      });
      const completedSum = await tx.refund.aggregate({
        where: { paymentId, status: 'COMPLETED' },
        _sum: { amountIdr: true },
      });
      const totalCompleted = completedSum._sum.amountIdr ?? 0;
      if (totalCompleted > refund.payment.amountIdr) {
        throw new ConflictException(
          'Total refund melebihi nominal pembayaran',
        );
      }
      const nextPaymentStatus: PaymentStatus =
        totalCompleted >= refund.payment.amountIdr
          ? 'REFUNDED'
          : 'PARTIALLY_REFUNDED';
      const previousPaymentStatus = refund.payment.status;
      if (previousPaymentStatus !== nextPaymentStatus) {
        await tx.payment.update({
          where: { id: paymentId },
          data: { status: nextPaymentStatus },
        });
        await tx.paymentStatusHistory.create({
          data: {
            paymentId,
            fromStatus: previousPaymentStatus,
            toStatus: nextPaymentStatus,
            changedById: actor.id,
            reason: 'REFUND_COMPLETED',
          },
        });
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'PAYMENT_STATUS_CHANGED',
            resourceType: 'Payment',
            resourceId: paymentId,
            metadata: {
              paymentId,
              fromStatus: previousPaymentStatus,
              toStatus: nextPaymentStatus,
              reasonCode: 'REFUND_COMPLETED',
            },
          },
          tx,
        );
      }
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'REFUND_COMPLETED',
          resourceType: 'Refund',
          resourceId: id,
          metadata: {
            refundId: id,
            paymentId,
            fromStatus: 'PROCESSING',
            toStatus: 'COMPLETED',
          },
        },
        tx,
      );
      return updated;
    });
  }

  async report(actor: AuthPrincipal, query: PaymentReportQueryDto) {
    await this.policy.assertPaymentReportRead(actor);
    const createdAt = parseDateRange(query.from, query.to);
    const paymentWhere: Prisma.PaymentWhereInput = {
      ...(createdAt ? { createdAt } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const refundWhere: Prisma.RefundWhereInput = {
      ...(createdAt ? { createdAt } : {}),
      ...(query.status ? { payment: { status: query.status } } : {}),
    };

    const paymentGroups = await this.db.payment.groupBy({
      by: ['status'],
      where: paymentWhere,
      _count: { _all: true },
      _sum: { amountIdr: true },
    });
    const refundGroups = await this.db.refund.groupBy({
      by: ['status'],
      where: refundWhere,
      _count: { _all: true },
      _sum: { amountIdr: true },
    });

    const paymentsByStatus = paymentGroups
      .map((g) => ({
        status: g.status,
        count: g._count._all,
        amountIdr: g._sum.amountIdr ?? 0,
      }))
      .sort((a, b) => a.status.localeCompare(b.status));
    const refundsByStatus = refundGroups
      .map((g) => ({
        status: g.status,
        count: g._count._all,
        amountIdr: g._sum.amountIdr ?? 0,
      }))
      .sort((a, b) => a.status.localeCompare(b.status));

    let paymentsCount = 0;
    let grossBilledIdr = 0;
    let verifiedPaidIdr = 0;
    let outstandingIdr = 0;
    let rejectedCount = 0;
    let rejectedAmountIdr = 0;
    for (const bucket of paymentsByStatus) {
      paymentsCount += bucket.count;
      grossBilledIdr += bucket.amountIdr;
      if (VERIFIED_TOTAL_STATUSES.includes(bucket.status)) {
        verifiedPaidIdr += bucket.amountIdr;
      }
      if (OUTSTANDING_PAYMENT_STATUSES.includes(bucket.status)) {
        outstandingIdr += bucket.amountIdr;
      }
      if (bucket.status === 'REJECTED') {
        rejectedCount += bucket.count;
        rejectedAmountIdr += bucket.amountIdr;
      }
    }

    let refundedCount = 0;
    let refundedAmountIdr = 0;
    let pendingRefundCount = 0;
    let pendingRefundAmountIdr = 0;
    let rejectedRefundCount = 0;
    let rejectedRefundAmountIdr = 0;
    for (const bucket of refundsByStatus) {
      if (bucket.status === 'COMPLETED') {
        refundedCount += bucket.count;
        refundedAmountIdr += bucket.amountIdr;
      } else if (REFUND_PENDING_STATUSES.includes(bucket.status)) {
        pendingRefundCount += bucket.count;
        pendingRefundAmountIdr += bucket.amountIdr;
      } else if (bucket.status === 'REJECTED') {
        rejectedRefundCount += bucket.count;
        rejectedRefundAmountIdr += bucket.amountIdr;
      }
    }

    await this.audit.record({
      actorId: actor.id,
      action: 'PAYMENT_REPORT_READ',
      resourceType: 'PaymentReport',
      metadata: {
        scope:
          actor.role === 'MANAGEMENT'
            ? 'MANAGEMENT_AGGREGATE'
            : 'FINANCE_AGGREGATE',
        hasPeriod: Boolean(query.from || query.to),
        hasStatus: Boolean(query.status),
      },
    });

    return {
      period: {
        from: createdAt?.gte?.toISOString() ?? null,
        to: createdAt?.lte?.toISOString() ?? null,
      },
      status: query.status ?? null,
      currency: 'IDR',
      paymentsCount,
      grossBilledIdr,
      verifiedPaidIdr,
      outstandingIdr,
      rejectedCount,
      rejectedAmountIdr,
      refundedCount,
      refundedAmountIdr,
      pendingRefundCount,
      pendingRefundAmountIdr,
      rejectedRefundCount,
      rejectedRefundAmountIdr,
      paymentsByStatus,
      refundsByStatus,
    };
  }
}
