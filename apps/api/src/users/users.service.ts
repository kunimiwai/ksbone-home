import { Injectable, NotFoundException } from '@nestjs/common';
import { UserRole, UserStatus } from '@prisma/client';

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
      const target = await tx.user.findUnique({
        where: { id: targetId },
      });
      if (!target) throw new NotFoundException();

      await this.policy.assertUserAdminAccess(
        { id: actor.id, role: actor.role },
        { id: target.id, role: target.role },
        'status',
      );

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
