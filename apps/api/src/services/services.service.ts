import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';

import { AuditService } from '../auth/audit.service';
import { AuthPrincipal } from '../auth/auth.types';
import { AccessPolicy } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateServiceDto, UpdateServiceDto } from './services.dto';

const ADMIN_ROLES: UserRole[] = ['ADMIN', 'SUPERADMIN'];

function normalizeName(value: string): string {
  const name = value.trim();
  if (name.length < 2 || name.length > 120) {
    throw new BadRequestException('Nama layanan harus 2-120 karakter');
  }
  return name;
}

function normalizeDescription(value?: string | null): string | null {
  if (value === undefined || value === null) return null;
  const description = value.trim();
  return description.length > 0 ? description : null;
}

@Injectable()
export class ServicesService {
  constructor(
    private db: PrismaService,
    private policy: AccessPolicy,
    private audit: AuditService,
  ) {}

  async list(actor: AuthPrincipal, includeInactive = false) {
    await this.policy.assertServiceRead(actor, { includeInactive });
    return this.db.service.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: { name: 'asc' },
      take: 200,
    });
  }

  async getOne(actor: AuthPrincipal, id: string) {
    await this.policy.assertServiceRead(actor, { serviceId: id });
    const service = await this.db.service.findUnique({ where: { id } });
    if (!service) throw new NotFoundException('Layanan tidak ditemukan');
    if (!service.active && !ADMIN_ROLES.includes(actor.role)) {
      throw new NotFoundException('Layanan tidak ditemukan');
    }
    return service;
  }

  async create(actor: AuthPrincipal, dto: CreateServiceDto) {
    await this.policy.assertServiceManage(actor);
    const name = normalizeName(dto.name);
    const description = normalizeDescription(dto.description);

    return this.db.$transaction(async (tx) => {
      const service = await tx.service.create({
        data: {
          name,
          description,
          durationMinutes: dto.durationMinutes,
          priceIdr: dto.priceIdr,
          active: dto.active ?? true,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'SERVICE_CREATED',
          resourceType: 'Service',
          resourceId: service.id,
          metadata: {
            durationMinutes: service.durationMinutes,
            priceIdr: service.priceIdr,
            active: service.active,
          },
        },
        tx,
      );
      return service;
    });
  }

  async update(actor: AuthPrincipal, id: string, dto: UpdateServiceDto) {
    await this.policy.assertServiceManage(actor, id);

    return this.db.$transaction(async (tx) => {
      const existing = await tx.service.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Layanan tidak ditemukan');

      const data: Prisma.ServiceUpdateInput = {};
      if (dto.name !== undefined) data.name = normalizeName(dto.name);
      if (dto.description !== undefined) {
        data.description = normalizeDescription(dto.description);
      }
      if (dto.durationMinutes !== undefined) {
        data.durationMinutes = dto.durationMinutes;
      }
      if (dto.priceIdr !== undefined) data.priceIdr = dto.priceIdr;
      if (dto.active !== undefined) data.active = dto.active;

      const changedFields = Object.keys(data);
      if (changedFields.length === 0) {
        throw new BadRequestException('Tidak ada perubahan layanan');
      }

      const updated = await tx.service.update({ where: { id }, data });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'SERVICE_UPDATED',
          resourceType: 'Service',
          resourceId: updated.id,
          metadata: {
            changedFields,
            active: updated.active,
            priceIdr: updated.priceIdr,
            durationMinutes: updated.durationMinutes,
          },
        },
        tx,
      );
      return updated;
    });
  }
}
