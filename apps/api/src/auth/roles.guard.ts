import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';

import { AuditService } from './audit.service';
import { AuthPrincipal } from './auth.types';
import { IS_PUBLIC_KEY } from './public.decorator';
import { ROLES_KEY } from './roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthPrincipal | undefined;

    const missingPolicy = !Array.isArray(required) || required.length === 0;
    const denied = !user || missingPolicy || !required.includes(user.role);
    if (denied) {
      const reason = !user
        ? 'NO_USER_CONTEXT'
        : missingPolicy
          ? 'MISSING_ROLE_POLICY'
          : 'ROLE_MISMATCH';
      const rawPath = String(req.originalUrl ?? req.url ?? '');
      const path = rawPath.split('?')[0].slice(0, 200);
      await this.audit.record({
        actorId: user?.id ?? null,
        action: 'ACCESS_DENIED',
        resourceType: 'Route',
        resourceId: null,
        metadata: {
          reason,
          method: req.method,
          path,
        },
      });
      throw new ForbiddenException('Akses ditolak');
    }

    return true;
  }
}
