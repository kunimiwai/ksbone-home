import { Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';

import { AuthPrincipal } from '../auth/auth.types';
import { AccessPolicy } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BookingsService {
  constructor(
    private db: PrismaService,
    private policy: AccessPolicy,
  ) {}

  async create(
    u: { id: string; role: UserRole },
    d: {
      serviceId: string;
      scheduledAt: string;
      address: string;
      notes?: string;
    },
  ) {
    const s = await this.db.service.findFirst({
      where: { id: d.serviceId, active: true },
    });
    if (!s) throw new NotFoundException('Layanan tidak tersedia');

    return this.db.booking.create({
      data: {
        customerId: u.id,
        serviceId: s.id,
        scheduledAt: new Date(d.scheduledAt),
        address: d.address,
        notes: d.notes,
        priceSnapshotIdr: s.priceIdr,
      },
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
    const booking = await this.db.booking.findUnique({ where: { id } });
    if (!booking) throw new NotFoundException();

    await this.policy.assertBookingRead(user, booking);
    return booking;
  }

  async cancel(user: AuthPrincipal, id: string) {
    const booking = await this.db.booking.findUnique({ where: { id } });
    if (!booking) throw new NotFoundException();

    await this.policy.assertBookingCancel(user, booking);
    return this.db.booking.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
  }
}
