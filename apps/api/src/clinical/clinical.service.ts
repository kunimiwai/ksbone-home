import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, EncounterStatus, Prisma } from '@prisma/client';

import { AuditService } from '../auth/audit.service';
import { AuthPrincipal } from '../auth/auth.types';
import { AccessPolicy } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAssessmentDto,
  CreateEncounterDto,
  CreateProgressDto,
  UpdateEncounterStatusDto,
} from './clinical.dto';

const ENCOUNTER_READ_ROLES = ['ADMIN', 'SUPERADMIN'];
const ELIGIBLE_BOOKING_STATUSES = ['IN_PROGRESS', 'COMPLETED'];

function normalizeOptionalText(value?: string | null): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAssessment(dto: CreateAssessmentDto) {
  const fields = {
    chiefComplaint: normalizeOptionalText(dto.chiefComplaint),
    relevantHistory: normalizeOptionalText(dto.relevantHistory),
    examinationFindings: normalizeOptionalText(dto.examinationFindings),
    rehabilitationGoals: normalizeOptionalText(dto.rehabilitationGoals),
    planAndInterventions: normalizeOptionalText(dto.planAndInterventions),
    outcomeEvaluation: normalizeOptionalText(dto.outcomeEvaluation),
  };
  const fieldCount = Object.values(fields).filter((v) => v !== null).length;
  if (fieldCount === 0) {
    throw new BadRequestException(
      'Minimal satu bagian asesmen harus diisi',
    );
  }
  return { fields, fieldCount };
}

type EncounterWithBooking = {
  id: string;
  bookingId: string;
  customerId: string | null;
  therapistId: string | null;
  status: EncounterStatus;
  statusReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  cancelledAt: Date | null;
  releasedToCustomerAt: Date | null;
  releasedProgressVersion: number | null;
  booking: {
    id: string;
    status: BookingStatus;
    customerId?: string;
    therapistId?: string | null;
    scheduledAt: Date;
    serviceNameSnapshot: string | null;
  };
};

function toOperational(encounter: EncounterWithBooking) {
  return {
    id: encounter.id,
    bookingId: encounter.bookingId,
    customerId: encounter.customerId,
    therapistId: encounter.therapistId,
    status: encounter.status,
    createdAt: encounter.createdAt,
    updatedAt: encounter.updatedAt,
    completedAt: encounter.completedAt,
    cancelledAt: encounter.cancelledAt,
    releasedToCustomerAt: encounter.releasedToCustomerAt,
    releasedProgressVersion: encounter.releasedProgressVersion,
    booking: {
      id: encounter.booking.id,
      status: encounter.booking.status,
      scheduledAt: encounter.booking.scheduledAt,
      serviceNameSnapshot: encounter.booking.serviceNameSnapshot,
    },
  };
}

@Injectable()
export class ClinicalService {
  constructor(
    private db: PrismaService,
    private policy: AccessPolicy,
    private audit: AuditService,
  ) {}

  private async lockBooking(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private async lockEncounter(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "ClinicalEncounter" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  async list(actor: AuthPrincipal) {
    if (ENCOUNTER_READ_ROLES.includes(actor.role)) {
      await this.policy.assertEncounterOperationalRead(actor);
      const rows = await this.db.clinicalEncounter.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          bookingId: true,
          customerId: true,
          therapistId: true,
          status: true,
          statusReason: true,
          createdAt: true,
          updatedAt: true,
          completedAt: true,
          cancelledAt: true,
          releasedToCustomerAt: true,
          releasedProgressVersion: true,
          booking: {
            select: {
              id: true,
              status: true,
              scheduledAt: true,
              serviceNameSnapshot: true,
            },
          },
        },
      });
      await this.audit.record({
        actorId: actor.id,
        action: 'CLINICAL_ENCOUNTER_LISTED',
        resourceType: 'ClinicalEncounter',
        resourceId: null,
        metadata: { scope: 'OPERATIONAL', count: rows.length },
      });
      return rows.map(toOperational);
    }

    const rows = await this.db.clinicalEncounter.findMany({
      where: {
        therapistId: actor.id,
        booking: { therapistId: actor.id },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        bookingId: true,
        customerId: true,
        therapistId: true,
        status: true,
        statusReason: true,
        createdAt: true,
        updatedAt: true,
        completedAt: true,
        cancelledAt: true,
        releasedToCustomerAt: true,
        releasedProgressVersion: true,
        booking: {
          select: {
            id: true,
            status: true,
            scheduledAt: true,
            serviceNameSnapshot: true,
          },
        },
        assessmentRevisions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { version: true, createdAt: true },
        },
        progressRevisions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { version: true, createdAt: true },
        },
      },
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'CLINICAL_ENCOUNTER_LISTED',
      resourceType: 'ClinicalEncounter',
      resourceId: null,
      metadata: { scope: 'CLINICAL', count: rows.length },
    });
    return rows.map((row) => ({
      ...toOperational(row),
      latestAssessmentVersion: row.assessmentRevisions[0]?.version ?? null,
      latestProgressVersion: row.progressRevisions[0]?.version ?? null,
    }));
  }

  async getOne(actor: AuthPrincipal, id: string) {
    if (ENCOUNTER_READ_ROLES.includes(actor.role)) {
      const operational = await this.db.clinicalEncounter.findUnique({
        where: { id },
        select: {
          id: true,
          bookingId: true,
          customerId: true,
          therapistId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          completedAt: true,
          cancelledAt: true,
          releasedToCustomerAt: true,
          releasedProgressVersion: true,
          booking: {
            select: {
              id: true,
              status: true,
              scheduledAt: true,
              serviceNameSnapshot: true,
            },
          },
        },
      });
      if (!operational) throw new NotFoundException('Encounter tidak ditemukan');
      await this.policy.assertEncounterOperationalRead(actor, id);
      await this.audit.record({
        actorId: actor.id,
        action: 'CLINICAL_ENCOUNTER_READ',
        resourceType: 'ClinicalEncounter',
        resourceId: id,
        metadata: { scope: 'OPERATIONAL' },
      });
      return toOperational(operational as EncounterWithBooking);
    }

    const encounter = await this.db.clinicalEncounter.findUnique({
      where: { id },
      include: {
        booking: {
          select: {
            id: true,
            status: true,
            customerId: true,
            therapistId: true,
            scheduledAt: true,
            serviceNameSnapshot: true,
          },
        },
        assessmentRevisions: { orderBy: { version: 'asc' } },
        progressRevisions: { orderBy: { version: 'asc' } },
        statusHistory: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!encounter) throw new NotFoundException('Encounter tidak ditemukan');

    await this.policy.assertEncounterTherapist(actor, encounter);
    await this.audit.record({
      actorId: actor.id,
      action: 'CLINICAL_ENCOUNTER_READ',
      resourceType: 'ClinicalEncounter',
      resourceId: id,
      metadata: { scope: 'CLINICAL' },
    });

    return {
      ...toOperational(encounter),
      statusReason: encounter.statusReason,
      assessments: encounter.assessmentRevisions.map((r) => ({
        id: r.id,
        version: r.version,
        chiefComplaint: r.chiefComplaint,
        relevantHistory: r.relevantHistory,
        examinationFindings: r.examinationFindings,
        rehabilitationGoals: r.rehabilitationGoals,
        planAndInterventions: r.planAndInterventions,
        outcomeEvaluation: r.outcomeEvaluation,
        changeReason: r.changeReason,
        createdById: r.createdById,
        createdAt: r.createdAt,
      })),
      progressNotes: encounter.progressRevisions.map((r) => ({
        id: r.id,
        version: r.version,
        sessionSummary: r.sessionSummary,
        followUp: r.followUp,
        changeReason: r.changeReason,
        createdById: r.createdById,
        createdAt: r.createdAt,
      })),
      statusHistory: encounter.statusHistory.map((h) => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        changedById: h.changedById,
        reason: h.reason,
        createdAt: h.createdAt,
      })),
    };
  }

  async create(actor: AuthPrincipal, dto: CreateEncounterDto) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockBooking(tx, dto.bookingId);
        const booking = await tx.booking.findUnique({
          where: { id: dto.bookingId },
          select: {
            id: true,
            customerId: true,
            therapistId: true,
            status: true,
            scheduledAt: true,
            serviceNameSnapshot: true,
          },
        });
        if (!booking) throw new NotFoundException('Booking tidak ditemukan');
        await this.policy.assertEncounterCreate(actor, booking);
        if (!ELIGIBLE_BOOKING_STATUSES.includes(booking.status)) {
          throw new ConflictException(
            'Status booking tidak mengizinkan pembuatan encounter',
          );
        }

        const existing = await tx.clinicalEncounter.findUnique({
          where: { bookingId: booking.id },
          select: { id: true },
        });
        if (existing) {
          throw new ConflictException('Encounter untuk booking ini sudah ada');
        }

        const encounter = await tx.clinicalEncounter.create({
          data: {
            bookingId: booking.id,
            customerId: booking.customerId,
            therapistId: actor.id,
            status: 'IN_PROGRESS',
            statusHistory: {
              create: {
                toStatus: 'IN_PROGRESS',
                changedById: actor.id,
                reason: 'ENCOUNTER_CREATED',
              },
            },
          },
          include: {
            booking: {
              select: {
                id: true,
                status: true,
                scheduledAt: true,
                serviceNameSnapshot: true,
              },
            },
          },
        });
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'CLINICAL_ENCOUNTER_CREATED',
            resourceType: 'ClinicalEncounter',
            resourceId: encounter.id,
            metadata: {
              bookingId: booking.id,
              status: encounter.status,
            },
          },
          tx,
        );
        return toOperational(encounter);
      });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('Encounter untuk booking ini sudah ada');
      }
      throw error;
    }
  }

  async addAssessment(
    actor: AuthPrincipal,
    encounterId: string,
    dto: CreateAssessmentDto,
  ) {
    const { fields, fieldCount } = normalizeAssessment(dto);
    const changeReason = normalizeOptionalText(dto.changeReason);

    return this.db.$transaction(async (tx) => {
      await this.lockEncounter(tx, encounterId);
      const encounter = await tx.clinicalEncounter.findUnique({
        where: { id: encounterId },
        include: {
          booking: {
            select: { id: true, customerId: true, therapistId: true },
          },
        },
      });
      if (!encounter) throw new NotFoundException('Encounter tidak ditemukan');
      await this.policy.assertEncounterContentWrite(actor, encounter);

      const latest = await tx.clinicalAssessmentRevision.findFirst({
        where: { encounterId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (latest?.version ?? 0) + 1;
      const revision = await tx.clinicalAssessmentRevision.create({
        data: {
          encounterId,
          version,
          ...fields,
          changeReason,
          createdById: actor.id,
        },
      });
      await tx.clinicalEncounter.update({
        where: { id: encounterId },
        data: { updatedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action:
            version === 1
              ? 'CLINICAL_ASSESSMENT_CREATED'
              : 'CLINICAL_ASSESSMENT_REVISED',
          resourceType: 'ClinicalAssessmentRevision',
          resourceId: revision.id,
          metadata: {
            encounterId,
            version,
            fieldCount,
            hasReason: Boolean(changeReason),
          },
        },
        tx,
      );
      return revision;
    });
  }

  async addProgress(
    actor: AuthPrincipal,
    encounterId: string,
    dto: CreateProgressDto,
  ) {
    const sessionSummary = normalizeOptionalText(dto.sessionSummary);
    if (!sessionSummary) {
      throw new BadRequestException('Ringkasan perkembangan wajib diisi');
    }
    const followUp = normalizeOptionalText(dto.followUp);
    const changeReason = normalizeOptionalText(dto.changeReason);

    return this.db.$transaction(async (tx) => {
      await this.lockEncounter(tx, encounterId);
      const encounter = await tx.clinicalEncounter.findUnique({
        where: { id: encounterId },
        include: {
          booking: {
            select: { id: true, customerId: true, therapistId: true },
          },
        },
      });
      if (!encounter) throw new NotFoundException('Encounter tidak ditemukan');
      await this.policy.assertEncounterContentWrite(actor, encounter);

      const latest = await tx.clinicalProgressRevision.findFirst({
        where: { encounterId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (latest?.version ?? 0) + 1;
      const revision = await tx.clinicalProgressRevision.create({
        data: {
          encounterId,
          version,
          sessionSummary,
          followUp,
          changeReason,
          createdById: actor.id,
        },
      });
      await tx.clinicalEncounter.update({
        where: { id: encounterId },
        data: { updatedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action:
            version === 1
              ? 'CLINICAL_PROGRESS_CREATED'
              : 'CLINICAL_PROGRESS_REVISED',
          resourceType: 'ClinicalProgressRevision',
          resourceId: revision.id,
          metadata: {
            encounterId,
            version,
            hasPlan: Boolean(followUp),
            hasReason: Boolean(changeReason),
          },
        },
        tx,
      );
      return revision;
    });
  }

  async updateStatus(
    actor: AuthPrincipal,
    encounterId: string,
    dto: UpdateEncounterStatusDto,
  ) {
    const reason = normalizeOptionalText(dto.reason);
    return this.db.$transaction(async (tx) => {
      await this.lockEncounter(tx, encounterId);
      const encounter = await tx.clinicalEncounter.findUnique({
        where: { id: encounterId },
        include: {
          booking: {
            select: { id: true, customerId: true, therapistId: true },
          },
        },
      });
      if (!encounter) throw new NotFoundException('Encounter tidak ditemukan');
      await this.policy.assertEncounterStatusUpdate(
        actor,
        encounter,
        dto.status,
      );

      const now = new Date();
      const updated = await tx.clinicalEncounter.update({
        where: { id: encounterId },
        data: {
          status: dto.status,
          statusReason: reason,
          ...(dto.status === 'COMPLETED'
            ? { completedAt: now }
            : { cancelledAt: now }),
        },
        include: {
          booking: {
            select: {
              id: true,
              status: true,
              scheduledAt: true,
              serviceNameSnapshot: true,
            },
          },
        },
      });
      await tx.encounterStatusHistory.create({
        data: {
          encounterId,
          fromStatus: encounter.status,
          toStatus: dto.status,
          changedById: actor.id,
          reason,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'CLINICAL_ENCOUNTER_CLOSED',
          resourceType: 'ClinicalEncounter',
          resourceId: encounterId,
          metadata: {
            fromStatus: encounter.status,
            toStatus: dto.status,
            hasReason: Boolean(reason),
          },
        },
        tx,
      );
      return toOperational(updated);
    });
  }

  async releaseToCustomer(actor: AuthPrincipal, encounterId: string) {
    return this.db.$transaction(async (tx) => {
      await this.lockEncounter(tx, encounterId);
      const encounter = await tx.clinicalEncounter.findUnique({
        where: { id: encounterId },
        include: {
          booking: {
            select: { id: true, customerId: true, therapistId: true },
          },
          progressRevisions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { version: true },
          },
        },
      });
      if (!encounter) throw new NotFoundException('Encounter tidak ditemukan');
      await this.policy.assertEncounterTherapist(actor, encounter);
      if (encounter.status !== 'COMPLETED') {
        throw new ConflictException('Encounter belum selesai');
      }
      const latest = encounter.progressRevisions[0];
      if (!latest) {
        throw new ConflictException(
          'Belum ada catatan progres untuk dibagikan',
        );
      }

      const now = new Date();
      const updated = await tx.clinicalEncounter.update({
        where: { id: encounterId },
        data: {
          releasedToCustomerAt: now,
          releasedById: actor.id,
          releasedProgressVersion: latest.version,
        },
        select: {
          id: true,
          releasedToCustomerAt: true,
          releasedProgressVersion: true,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'CLINICAL_PROGRESS_RELEASED',
          resourceType: 'ClinicalEncounter',
          resourceId: encounterId,
          metadata: { releasedVersion: latest.version },
        },
        tx,
      );
      return updated;
    });
  }

  async customerProgress(actor: AuthPrincipal) {
    await this.policy.assertCustomerProgressRead(actor);
    const rows = await this.db.clinicalEncounter.findMany({
      where: {
        status: 'COMPLETED',
        releasedProgressVersion: { not: null },
        booking: { customerId: actor.id },
      },
      orderBy: { completedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        bookingId: true,
        status: true,
        completedAt: true,
        releasedToCustomerAt: true,
        releasedProgressVersion: true,
        booking: {
          select: {
            id: true,
            scheduledAt: true,
            serviceNameSnapshot: true,
          },
        },
        progressRevisions: {
          select: {
            version: true,
            sessionSummary: true,
            followUp: true,
            createdAt: true,
          },
        },
      },
    });
    const items = rows.flatMap((row) => {
      const released = row.progressRevisions.find(
        (revision) => revision.version === row.releasedProgressVersion,
      );
      if (!released) return [];
      return [
        {
          id: row.id,
          bookingId: row.bookingId,
          status: row.status,
          completedAt: row.completedAt,
          releasedToCustomerAt: row.releasedToCustomerAt,
          booking: row.booking,
          progress: {
            version: released.version,
            sessionSummary: released.sessionSummary,
            followUp: released.followUp,
            createdAt: released.createdAt,
          },
        },
      ];
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'CLINICAL_PROGRESS_READ',
      resourceType: 'ClinicalProgress',
      resourceId: null,
      metadata: { scope: 'CUSTOMER_RELEASED', count: items.length },
    });
    return items;
  }
}
