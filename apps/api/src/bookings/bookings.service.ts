import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, Prisma, UserRole } from '@prisma/client';

import { AuditService } from '../auth/audit.service';
import { AuthPrincipal } from '../auth/auth.types';
import { AccessPolicy } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssignBookingDto,
  CreateBookingDto,
  RescheduleBookingDto,
  ScheduleCreateDto,
  ScheduleUpdateDto,
  ScheduleFilterDto,
  TherapistWorkHoursDto,
  TherapistAvailabilityDto,
  TherapistBlockedScheduleDto,
  TherapistTimeOffDto,
  UpdateBookingStatusDto,
} from './bookings.dto';

const BOOKING_ADMIN_ROLES: UserRole[] = ['ADMIN', 'SUPERADMIN'];
const NON_TERMINAL_EXCLUDED: BookingStatus[] = ['CANCELLED', 'COMPLETED'];
const MAX_SERVICE_DURATION_MINUTES = 1440;

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

function intervalsOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

function parseScheduledAt(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('Waktu kunjungan tidak valid');
  }
  if (date.getTime() <= Date.now()) {
    throw new BadRequestException('Waktu kunjungan harus di masa depan');
  }
  return date;
}

function normalizeOptionalText(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  return text.length > 0 ? text : null;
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

function isWithinWindow(start: Date, end: Date, checkStart: Date, checkEnd: Date): boolean {
  return start < checkEnd && checkStart < end;
}

@Injectable()
export class BookingsService {
  constructor(
    private db: PrismaService,
    private policy: AccessPolicy,
    private audit: AuditService,
  ) {}

  private async $queryRaw(sql: string): Promise<any> {
    return this.db.$queryRawUnsafe(sql);
  }

  private async $executeRaw(sql: string): Promise<any> {
    return this.db.$executeRawUnsafe(sql);
  }

  private async lockUser(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private async lockBooking(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private resolveDuration(booking: {
    serviceDurationMinutesSnapshot: number | null;
    service?: { durationMinutes: number } | null;
  }): number {
    const duration =
      booking.serviceDurationMinutesSnapshot ??
      booking.service?.durationMinutes;
    if (!duration || duration <= 0) {
      throw new BadRequestException('Durasi layanan tidak valid');
    }
    return duration;
  }

  private async assertCustomerSlotFree(
    tx: Prisma.TransactionClient,
    customerId: string,
    start: Date,
    durationMinutes: number,
    excludeBookingId?: string,
  ): Promise<void> {
    const end = addMinutes(start, durationMinutes);
    const windowStart = addMinutes(start, -MAX_SERVICE_DURATION_MINUTES);
    const candidates = await tx.booking.findMany({
      where: {
        customerId,
        ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
        status: { notIn: NON_TERMINAL_EXCLUDED },
        scheduledAt: { gt: windowStart, lt: end },
      },
      select: {
        scheduledAt: true,
        serviceDurationMinutesSnapshot: true,
        service: { select: { durationMinutes: true } },
      },
    });
    for (const candidate of candidates) {
      const duration =
        candidate.serviceDurationMinutesSnapshot ??
        candidate.service.durationMinutes;
      if (isWithinWindow(start, end, candidate.scheduledAt, addMinutes(candidate.scheduledAt, duration))) {
        throw new ConflictException('Jadwal customer bentrok dengan booking lain');
      }
    }
  }

  private async assertTherapistSlotFree(
    tx: Prisma.TransactionClient,
    therapistId: string,
    start: Date,
    durationMinutes: number,
    excludeBookingId?: string,
  ): Promise<void> {
    const end = addMinutes(start, durationMinutes);
    const windowStart = addMinutes(start, -MAX_SERVICE_DURATION_MINUTES);
    const candidates = await tx.booking.findMany({
      where: {
        therapistId,
        ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
        status: { notIn: NON_TERMINAL_EXCLUDED },
        scheduledAt: { gt: windowStart, lt: end },
      },
      select: {
        scheduledAt: true,
        serviceDurationMinutesSnapshot: true,
        service: { select: { durationMinutes: true } },
      },
    });
    for (const candidate of candidates) {
      const duration =
        candidate.serviceDurationMinutesSnapshot ??
        candidate.service.durationMinutes;
      if (isWithinWindow(start, end, candidate.scheduledAt, addMinutes(candidate.scheduledAt, duration))) {
        throw new ConflictException('Jadwal fisioterapis bentrok dengan booking lain');
      }
    }
  }

  // -- Booking CRUD --

  async create(
    u: { id: string; role: UserRole },
    d: CreateBookingDto,
    idempotencyKey?: string,
  ) {
    const key = normalizeIdempotencyKey(idempotencyKey);
    const scheduledAt = parseScheduledAt(d.scheduledAt);

    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, u.id);

      if (key) {
        const existing = await tx.booking.findFirst({
          where: { customerId: u.id, idempotencyKey: key },
        });
        if (existing) {
          const sameRequest =
            existing.serviceId === d.serviceId &&
            existing.scheduledAt.getTime() === scheduledAt.getTime() &&
            existing.address === d.address &&
            (existing.notes ?? null) === (d.notes ?? null);
          if (!sameRequest) {
            throw new ConflictException('Idempotency-Key sudah digunakan untuk permintaan berbeda');
          }
          return existing;
        }
      }

      const service = await tx.service.findUnique({
        where: { id: d.serviceId },
      });
      if (!service || !service.active) {
        throw new NotFoundException('Layanan tidak tersedia');
      }

      await this.assertCustomerSlotFree(tx, u.id, scheduledAt, service.durationMinutes);

      const booking = await tx.booking.create({
        data: {
          customerId: u.id,
          serviceId: service.id,
          scheduledAt,
          address: d.address,
          notes: d.notes,
          priceSnapshotIdr: service.priceIdr,
          serviceNameSnapshot: service.name,
          serviceDurationMinutesSnapshot: service.durationMinutes,
          serviceDescriptionSnapshot: service.description,
          idempotencyKey: key,
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          fromStatus: null,
          toStatus: 'REQUESTED',
          changedById: u.id,
        },
      });

      await this.audit.record(
        {
          actorId: u.id,
          action: 'BOOKING_CREATED',
          resourceType: 'Booking',
          resourceId: booking.id,
          metadata: {
            serviceId: service.id,
            scheduledAt: scheduledAt.toISOString(),
            durationMinutes: service.durationMinutes,
            priceSnapshotIdr: service.priceIdr,
            status: 'REQUESTED',
          },
        },
        tx,
      );

      const payment = await tx.payment.create({
        data: {
          bookingId: booking.id,
          amountIdr: booking.priceSnapshotIdr,
          currency: 'IDR',
          status: 'PENDING',
        },
      });
      await tx.paymentStatusHistory.create({
        data: {
          paymentId: payment.id,
          fromStatus: null,
          toStatus: 'PENDING',
          changedById: u.id,
          reason: 'BOOKING_CREATED',
        },
      });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'PAYMENT_CREATED',
          resourceType: 'Payment',
          resourceId: payment.id,
          metadata: {
            paymentId: payment.id,
            bookingId: booking.id,
            currency: payment.currency,
            status: payment.status,
          },
        },
        tx,
      );

      return booking;
    });
  }

  async list(u: AuthPrincipal) {
    if (
      u.role !== 'CUSTOMER' &&
      u.role !== 'FISIOTERAPIS' &&
      u.role !== 'ADMIN' &&
      u.role !== 'SUPERADMIN'
    ) {
      await this.policy.assertBookingRead(u, {
        id: '',
        customerId: '',
        therapistId: null,
      });
    }

    const where =
      u.role === 'CUSTOMER'
        ? { customerId: u.id }
        : u.role === 'FISIOTERAPIS'
          ? { therapistId: u.id }
          : {};

    return this.db.booking.findMany({
      where,
      orderBy: { scheduledAt: 'desc' },
      take: 100,
    });
  }

  async getOne(user: AuthPrincipal, id: string) {
    const booking = await this.db.booking.findUnique({
      where: { id },
      include: {
        statusHistory: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        assignments: {
          orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!booking) throw new NotFoundException();

    await this.policy.assertBookingRead(user, booking);
    const { statusHistory, assignments, ...rest } = booking;
    return {
      ...rest,
      statusHistory,
      ...(BOOKING_ADMIN_ROLES.includes(user.role)
        ? { assignmentHistory: assignments }
        : {}),
    };
  }

  async cancel(user: AuthPrincipal, id: string) {
    return this.db.$transaction(async (tx) => {
      await this.lockBooking(tx, id);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new NotFoundException();

      await this.policy.assertBookingCancel(user, booking);

      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "bookingId" = ${id}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUnique({ where: { bookingId: id } });
      const now = new Date();
      if (payment) {
        const unpaidStatuses = ['PENDING', 'REJECTED', 'FAILED'];
        const refundRequiredStatuses = ['VERIFIED', 'PAID', 'PARTIALLY_REFUNDED'];
        if (refundRequiredStatuses.includes(payment.status)) {
          const completed = await tx.refund.aggregate({
            where: { paymentId: payment.id, status: 'COMPLETED' },
            _sum: { amountIdr: true },
          });
          if ((completed._sum.amountIdr ?? 0) < payment.amountIdr) {
            throw new ConflictException('Pembayaran terverifikasi harus direfund penuh sebelum booking dibatalkan');
          }
        }
        const rejectedSubmissions = await tx.paymentSubmission.updateMany({
          where: { paymentId: payment.id, status: 'PENDING' },
          data: {
            status: 'REJECTED',
            rejectionReason: 'Booking dibatalkan',
            reviewedAt: now,
          },
        });
        if (unpaidStatuses.includes(payment.status)) {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'CANCELLED', cancelledAt: now },
          });
          await tx.paymentStatusHistory.create({
            data: {
              paymentId: payment.id,
              fromStatus: payment.status,
              toStatus: 'CANCELLED',
              changedById: user.id,
              reason: 'BOOKING_CANCELLED',
            },
          });
        }
      }

      const updated = await tx.booking.update({
        where: { id },
        data: { status: 'CANCELLED', therapistId: null },
      });
      await tx.assignment.updateMany({
        where: { bookingId: id, endedAt: null },
        data: { endedAt: now, endedReason: 'BOOKING_CANCELLED' },
      });
      await tx.bookingStatusHistory.create({
        data: {
          bookingId: id,
          fromStatus: booking.status,
          toStatus: 'CANCELLED',
          changedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'BOOKING_CANCELLED',
          resourceType: 'Booking',
          resourceId: id,
          metadata: {
            fromStatus: booking.status,
            toStatus: 'CANCELLED',
            hadTherapist: Boolean(booking.therapistId),
          },
        },
        tx,
      );
      return updated;
    });
  }

  async reschedule(
    user: AuthPrincipal,
    id: string,
    dto: RescheduleBookingDto,
  ) {
    const newStart = parseScheduledAt(dto.scheduledAt);

    return this.db.$transaction(async (tx) => {
      await this.lockBooking(tx, id);
      const booking = await tx.booking.findUnique({
        where: { id },
        include: { service: { select: { durationMinutes: true } } },
      });
      if (!booking) throw new NotFoundException('Booking tidak ditemukan');

      await this.policy.assertBookingReschedule(user, booking);

      if (booking.scheduledAt.getTime() === newStart.getTime()) {
        throw new BadRequestException('Waktu kunjungan baru harus berbeda');
      }

      const duration = this.resolveDuration(booking);
      await this.lockUser(tx, booking.customerId);
      await this.assertCustomerSlotFree(tx, booking.customerId, newStart, duration, booking.id);
      if (booking.therapistId) {
        await this.lockUser(tx, booking.therapistId);
        await this.assertTherapistSlotFree(tx, booking.therapistId, newStart, duration, booking.id);
      }

      const updated = await tx.booking.update({
        where: { id },
        data: { scheduledAt: newStart },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'BOOKING_RESCHEDULED',
          resourceType: 'Booking',
          resourceId: id,
          metadata: {
            fromScheduledAt: booking.scheduledAt.toISOString(),
            toScheduledAt: newStart.toISOString(),
          },
        },
        tx,
      );
      return updated;
    });
  }

  async assign(user: AuthPrincipal, id: string, dto: AssignBookingDto) {
    return this.db.$transaction(async (tx) => {
      await this.lockBooking(tx, id);
      const booking = await tx.booking.findUnique({
        where: { id },
        include: { service: { select: { durationMinutes: true } } },
      });
      if (!booking) throw new NotFoundException('Booking tidak ditemukan');

      await this.policy.assertBookingAssign(user, booking);

      const reason = normalizeOptionalText(dto.reason);
      const therapist = await tx.user.findUnique({
        where: { id: dto.therapistId },
        select: { id: true, role: true, status: true },
      });
      if (!therapist || therapist.role !== 'FISIOTERAPIS') {
        throw new BadRequestException('Fisioterapis tidak valid');
      }
      if (therapist.status !== 'ACTIVE') {
        throw new ConflictException('Akun fisioterapis tidak aktif');
      }

      const isFirstAssign = booking.status === 'CONFIRMED' && !booking.therapistId;
      const isReassign = booking.status === 'ASSIGNED' && Boolean(booking.therapistId);
      if (!isFirstAssign && !isReassign) {
        throw new ConflictException('Status booking tidak mengizinkan penugasan');
      }
      if (isReassign) {
        if (booking.therapistId === therapist.id) {
          throw new ConflictException('Fisioterapis sudah ditugask');
        }
        if (!reason) {
          throw new BadRequestException('Alasan penggantian fisioterapis wajib diisi');
        }
      }

      await this.lockUser(tx, therapist.id);
      const freshTherapist = await tx.user.findUnique({
        where: { id: therapist.id },
        select: { role: true, status: true },
      });
      if (!freshTherapist || freshTherapist.role !== 'FISIOTERAPIS') {
        throw new BadRequestException('Fisioterapis tidak valid');
      }
      if (freshTherapist.status !== 'ACTIVE') {
        throw new ConflictException('Akun fisioterapis tidak aktif');
      }

      const duration = this.resolveDuration(booking);
      await this.assertTherapistSlotFree(tx, therapist.id, booking.scheduledAt, duration, booking.id);

      await tx.assignment.updateMany({
        where: { bookingId: id, endedAt: null },
        data: { endedAt: new Date(), endedReason: isReassign ? reason : 'SUPERSEDED' },
      });
      const assignment = await tx.assignment.create({
        data: {
          bookingId: id,
          therapistId: therapist.id,
          assignedById: user.id,
          reason,
        },
      });

      const updated = await tx.booking.update({
        where: { id },
        data: {
          therapistId: therapist.id,
          ...(isFirstAssign ? { status: 'ASSIGNED' as BookingStatus } : {}),
        },
      });
      if (isFirstAssign) {
        await tx.bookingStatusHistory.create({
          data: {
            bookingId: id,
            fromStatus: booking.status,
            toStatus: 'ASSIGNED',
            changedById: user.id,
            reason,
          },
        });
      }
      await this.audit.record(
        {
          actorId: user.id,
          action: isReassign ? 'BOOKING_REASSIGNED' : 'BOOKING_ASSIGNED',
          resourceType: 'Booking',
          resourceId: id,
          metadata: {
            assignmentId: assignment.id,
            fromTherapistId: booking.therapistId,
            toTherapistId: therapist.id,
            reason,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async updateStatus(
    user: AuthPrincipal,
    id: string,
    dto: UpdateBookingStatusDto,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockBooking(tx, id);
      const booking = await tx.booking.findUnique({ where: { id } });
      if (!booking) throw new NotFoundException('Booking tidak ditemukan');

      await this.policy.assertBookingStatusUpdate(user, booking, dto.status);

      const reason = normalizeOptionalText(dto.reason);
      const updated = await tx.booking.update({
        where: { id },
        data: { status: dto.status },
      });
      if (dto.status === 'COMPLETED') {
        await tx.assignment.updateMany({
          where: { bookingId: id, endedAt: null },
          data: { endedAt: new Date(), endedReason: 'BOOKING_COMPLETED' },
        });
      }
      await tx.bookingStatusHistory.create({
        data: {
          bookingId: id,
          fromStatus: booking.status,
          toStatus: dto.status,
          changedById: user.id,
          reason,
        },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'BOOKING_STATUS_CHANGED',
          resourceType: 'Booking',
          resourceId: id,
          metadata: {
            fromStatus: booking.status,
            toStatus: dto.status,
            ...(reason ? { reason } : {}),
          },
        },
        tx,
      );
      return updated;
    });
  }

  // -- Phase 6.1: Scheduling CRUD (stubs - raw SQL pending DB availability) --

  async createSchedule(
    u: { id: string; role: UserRole },
    d: ScheduleCreateDto,
  ): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return { id: 'temp', message: 'Schedule creation pending DB recovery' };
  }

  async getSchedules(filter: ScheduleFilterDto): Promise<any[]> {
    // TODO: Implement with raw SQL when DB available
    return [];
  }

  async updateSchedule(id: string, d: ScheduleUpdateDto): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return { id, message: 'Schedule update pending DB recovery' };
  }

  // -- Phase 6.1: Therapist Work Hours --

  async getTherapistWorkHours(therapistId: string): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return [];
  }

  async setTherapistWorkHours(therapistId: string, dto: TherapistWorkHoursDto): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return { message: 'Therapist work hours set pending DB recovery' };
  }

  // -- Phase 6.1: Therapist Availability --

  async setTherapistAvailability(therapistId: string, dto: TherapistAvailabilityDto): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return { message: 'Therapist availability set pending DB recovery' };
  }

  // -- Phase 6.1: Blocked Schedule --

  async addBlockedSchedule(therapistId: string, dto: TherapistBlockedScheduleDto): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return { message: 'Blocked schedule added pending DB recovery' };
  }

  // -- Phase 6.1: Time Off --

  async addTherapistTimeOff(therapistId: string, dto: TherapistTimeOffDto): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return { message: 'Therapist time off added pending DB recovery' };
  }

  // -- Phase 6.1: Schedule Time Slots --

  async getScheduleTimeSlots(scheduleId: string): Promise<any> {
    // TODO: Implement with raw SQL when DB available
    return [];
  }
}