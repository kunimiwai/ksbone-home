import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';

import { AuditService } from '../auth/audit.service';
import { SAFE_USER_SELECT } from '../auth/auth.service';
import { AuthPrincipal } from '../auth/auth.types';
import { AccessPolicy } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(
    private db: PrismaService,
    private policy: AccessPolicy,
    private audit: AuditService,
  ) {}

  private async lockUser(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  private async assertNoActiveAssignments(
    tx: Prisma.TransactionClient,
    userId: string,
  ) {
    const active = await tx.assignment.findFirst({
      where: { therapistId: userId, endedAt: null },
      select: { id: true },
    });
    if (active) {
      throw new ConflictException('Fisioterapis masih memiliki penugasan aktif');
    }
  }

  async listActiveTherapists(actor: AuthPrincipal) {
    await this.policy.assertTherapistDirectoryRead(actor);
    return this.db.user.findMany({
      where: { role: 'FISIOTERAPIS', status: 'ACTIVE' },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
  }

  async changeRole(actor: AuthPrincipal, targetId: string, role: UserRole) {
    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, targetId);
      const target = await tx.user.findUnique({
        where: { id: targetId },
      });
      if (!target) throw new NotFoundException();

      await this.policy.assertUserAdminAccess(
        { id: actor.id, role: actor.role },
        { id: target.id, role: target.role },
        'role',
        role,
      );

      if (role !== 'FISIOTERAPIS') {
        await this.assertNoActiveAssignments(tx, target.id);
      }

      const updated = await tx.user.update({
        where: { id: target.id },
        data: { role },
        select: SAFE_USER_SELECT,
      });
      await tx.authSession.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'USER_ROLE_CHANGED',
          resourceType: 'User',
          resourceId: target.id,
          metadata: { fromRole: target.role, toRole: role },
        },
        tx,
      );

      return updated;
    });
  }

  async changeStatus(
    actor: AuthPrincipal,
    targetId: string,
    status: UserStatus,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, targetId);
      const target = await tx.user.findUnique({
        where: { id: targetId },
      });
      if (!target) throw new NotFoundException();

      await this.policy.assertUserAdminAccess(
        { id: actor.id, role: actor.role },
        { id: target.id, role: target.role },
        'status',
      );

      if (status !== 'ACTIVE') {
        await this.assertNoActiveAssignments(tx, target.id);
      }

      const updated = await tx.user.update({
        where: { id: target.id },
        data: { status },
        select: SAFE_USER_SELECT,
      });
      if (status !== 'ACTIVE') {
        await tx.authSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'USER_STATUS_CHANGED',
          resourceType: 'User',
          resourceId: target.id,
          metadata: { fromStatus: target.status, toStatus: status },
        },
        tx,
      );

      return updated;
    });
  }
}
