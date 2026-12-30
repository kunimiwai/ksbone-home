import { ForbiddenException, Injectable } from '@nestjs/common';
import { BookingStatus, UserRole } from '@prisma/client';

import { AuditService } from './audit.service';
import { AuthPrincipal } from './auth.types';

const BOOKING_READ_OPS: UserRole[] = ['ADMIN', 'SUPERADMIN'];
const BOOKING_CANCEL_ROLES: UserRole[] = ['CUSTOMER', 'ADMIN', 'SUPERADMIN'];
const ADMIN_ROLES: UserRole[] = ['ADMIN', 'SUPERADMIN'];
const SERVICE_READ_ROLES: UserRole[] = [
  'CUSTOMER',
  'FISIOTERAPIS',
  'ADMIN',
  'SUPERADMIN',
];
const RESCHEDULE_ROLES: UserRole[] = ['CUSTOMER', 'ADMIN', 'SUPERADMIN'];
const BOOKING_STATUS_UPDATE_ROLES: UserRole[] = [
  'FISIOTERAPIS',
  'ADMIN',
  'SUPERADMIN',
];
const CANCELLABLE_STATUSES = ['REQUESTED', 'CONFIRMED', 'ASSIGNED'];
const RESCHEDULABLE_STATUSES = ['REQUESTED', 'CONFIRMED', 'ASSIGNED'];
const STATUS_TRANSITIONS: Record<
  'ADMIN' | 'FISIOTERAPIS',
  Partial<Record<BookingStatus, BookingStatus[]>>
> = {
  ADMIN: {
    REQUESTED: ['CONFIRMED'],
    ASSIGNED: ['IN_PROGRESS'],
    IN_PROGRESS: ['COMPLETED'],
  },
  FISIOTERAPIS: {
    ASSIGNED: ['IN_PROGRESS'],
    IN_PROGRESS: ['COMPLETED'],
  },
};

@Injectable()
export class AccessPolicy {
  constructor(private audit: AuditService) {}

  private async deny(
    actorId: string | null | undefined,
    resourceType: string,
    resourceId: string | null,
    reason: string,
  ): Promise<never> {
    await this.audit.record({
      actorId: actorId ?? null,
      action: 'ACCESS_DENIED',
      resourceType,
      resourceId,
      metadata: { reason },
    });
    throw new ForbiddenException('Akses ditolak');
  }

  async assertOwnership(
    actor: AuthPrincipal,
    ownerId: string | null | undefined,
    resourceType: string,
    resourceId: string | null,
  ): Promise<void> {
    if (actor && actor.id === ownerId) return;
    return this.deny(
      actor?.id ?? null,
      resourceType,
      resourceId,
      'NOT_RESOURCE_OWNER',
    );
  }

  async assertBookingRead(
    actor: AuthPrincipal,
    booking: { id: string; customerId: string; therapistId: string | null },
  ): Promise<void> {
    if (BOOKING_READ_OPS.includes(actor.role)) return;
    if (actor.role === 'CUSTOMER') {
      if (booking.customerId === actor.id) return;
      return this.deny(actor.id, 'Booking', booking.id, 'NOT_BOOKING_OWNER');
    }
    if (actor.role === 'FISIOTERAPIS') {
      if (booking.therapistId === actor.id) return;
      return this.deny(
        actor.id,
        'Booking',
        booking.id,
        'NOT_ASSIGNED_THERAPIST',
      );
    }
    return this.deny(actor.id, 'Booking', booking.id, 'ROLE_NOT_ALLOWED');
  }

  async assertBookingCancel(
    actor: AuthPrincipal,
    booking: { id: string; customerId: string; status: string },
  ): Promise<void> {
    if (!BOOKING_CANCEL_ROLES.includes(actor.role)) {
      return this.deny(actor.id, 'Booking', booking.id, 'ROLE_NOT_ALLOWED');
    }
    if (actor.role === 'CUSTOMER' && booking.customerId !== actor.id) {
      return this.deny(actor.id, 'Booking', booking.id, 'NOT_BOOKING_OWNER');
    }
    if (!CANCELLABLE_STATUSES.includes(booking.status)) {
      return this.deny(
        actor.id,
        'Booking',
        booking.id,
        'INVALID_BOOKING_STATUS',
      );
    }
  }

  async assertUserAdminAccess(
    actor: { id: string; role: UserRole },
    target: { id: string; role: UserRole },
    kind: 'role' | 'status',
    newRole?: UserRole,
  ): Promise<void> {
    if (!ADMIN_ROLES.includes(actor.role)) {
      return this.deny(actor.id, 'User', target.id, 'ROLE_NOT_ALLOWED');
    }
    if (actor.id === target.id) {
      return this.deny(
        actor.id,
        'User',
        target.id,
        kind === 'role' ? 'SELF_ROLE_CHANGE' : 'SELF_STATUS_CHANGE',
      );
    }
    if (
      actor.role === 'ADMIN' &&
      (target.role === 'SUPERADMIN' ||
        (kind === 'role' && newRole === 'SUPERADMIN'))
    ) {
      return this.deny(actor.id, 'User', target.id, 'PRIVILEGE_ESCALATION');
    }
  }

  async assertServiceRead(
    actor: AuthPrincipal,
    options?: { includeInactive?: boolean; serviceId?: string | null },
  ): Promise<void> {
    if (!SERVICE_READ_ROLES.includes(actor.role)) {
      return this.deny(
        actor.id,
        'Service',
        options?.serviceId ?? null,
        'ROLE_NOT_ALLOWED',
      );
    }
    if (options?.includeInactive && !ADMIN_ROLES.includes(actor.role)) {
      return this.deny(
        actor.id,
        'Service',
        options?.serviceId ?? null,
        'INCLUDE_INACTIVE_NOT_ALLOWED',
      );
    }
  }

  async assertServiceManage(
    actor: AuthPrincipal,
    serviceId: string | null = null,
  ): Promise<void> {
    if (!ADMIN_ROLES.includes(actor.role)) {
      return this.deny(actor.id, 'Service', serviceId, 'ROLE_NOT_ALLOWED');
    }
  }

  async assertTherapistDirectoryRead(actor: AuthPrincipal): Promise<void> {
    if (!ADMIN_ROLES.includes(actor.role)) {
      return this.deny(actor.id, 'User', null, 'ROLE_NOT_ALLOWED');
    }
  }

  async assertBookingAssign(
    actor: AuthPrincipal,
    booking?: { id: string } | null,
  ): Promise<void> {
    if (!ADMIN_ROLES.includes(actor.role)) {
      return this.deny(
        actor.id,
        'Booking',
        booking?.id ?? null,
        'ROLE_NOT_ALLOWED',
      );
    }
  }

  async assertBookingReschedule(
    actor: AuthPrincipal,
    booking: { id: string; customerId: string; status: string },
  ): Promise<void> {
    if (!RESCHEDULE_ROLES.includes(actor.role)) {
      return this.deny(actor.id, 'Booking', booking.id, 'ROLE_NOT_ALLOWED');
    }
    if (actor.role === 'CUSTOMER' && booking.customerId !== actor.id) {
      return this.deny(
        actor.id,
        'Booking',
        booking.id,
        'NOT_BOOKING_OWNER',
      );
    }
    if (!RESCHEDULABLE_STATUSES.includes(booking.status)) {
      return this.deny(
        actor.id,
        'Booking',
        booking.id,
        'INVALID_BOOKING_STATUS',
      );
    }
  }

  async assertBookingStatusUpdate(
    actor: AuthPrincipal,
    booking: {
      id: string;
      therapistId: string | null;
      status: BookingStatus | string;
    },
    toStatus: BookingStatus,
  ): Promise<void> {
    if (!BOOKING_STATUS_UPDATE_ROLES.includes(actor.role)) {
      return this.deny(actor.id, 'Booking', booking.id, 'ROLE_NOT_ALLOWED');
    }
    if (actor.role === 'FISIOTERAPIS' && booking.therapistId !== actor.id) {
      return this.deny(
        actor.id,
        'Booking',
        booking.id,
        'NOT_ASSIGNED_THERAPIST',
      );
    }
    const roleKey = actor.role === 'FISIOTERAPIS' ? 'FISIOTERAPIS' : 'ADMIN';
    const allowed =
      STATUS_TRANSITIONS[roleKey][booking.status as BookingStatus] ?? [];
    if (!allowed.includes(toStatus)) {
      return this.deny(
        actor.id,
        'Booking',
        booking.id,
        'INVALID_STATUS_TRANSITION',
      );
    }
  }
}
