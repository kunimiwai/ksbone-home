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

  async changeRole(actor: AuthPrincipal, targetId: string, role: UserRole) {
    const target = await this.db.user.findUnique({
      where: { id: targetId },
    });
    if (!target) throw new NotFoundException();

    await this.policy.assertUserAdminAccess(
      { id: actor.id, role: actor.role },
      { id: target.id, role: target.role },
      'role',
      role,
    );

    await this.db.user.update({
      where: { id: target.id },
      data: { role },
    });
    await this.db.authSession.updateMany({
      where: { userId: target.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'USER_ROLE_CHANGED',
      resourceType: 'User',
      resourceId: target.id,
      metadata: { fromRole: target.role, toRole: role },
    });

    return this.db.user.findUnique({
      where: { id: target.id },
      select: SAFE_USER_SELECT,
    });
  }

  async changeStatus(
    actor: AuthPrincipal,
    targetId: string,
    status: UserStatus,
  ) {
    const target = await this.db.user.findUnique({
      where: { id: targetId },
    });
    if (!target) throw new NotFoundException();

    await this.policy.assertUserAdminAccess(
      { id: actor.id, role: actor.role },
      { id: target.id, role: target.role },
      'status',
    );

    await this.db.user.update({
      where: { id: target.id },
      data: { status },
    });
    if (status !== 'ACTIVE') {
      await this.db.authSession.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    await this.audit.record({
      actorId: actor.id,
      action: 'USER_STATUS_CHANGED',
      resourceType: 'User',
      resourceId: target.id,
      metadata: { fromStatus: target.status, toStatus: status },
    });

    return this.db.user.findUnique({
      where: { id: target.id },
      select: SAFE_USER_SELECT,
    });
  }
}
