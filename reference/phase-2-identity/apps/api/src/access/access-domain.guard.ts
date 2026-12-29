import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_DOMAIN_KEY, AccessDomain } from './access-domain.decorator';
import { AuthPrincipal } from '../auth/auth.types';

// Deny-by-default matrix. SUPERADMIN access is audited and should be explicitly granted
// only where operationally required; it is not a blanket clinical-data entitlement.
const grants: Record<AccessDomain, string[]> = {
  IDENTITY: ['CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'FAT', 'MANAGEMENT', 'SUPERADMIN'],
  CLINICAL: ['CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'SUPERADMIN'],
  FINANCE: ['CUSTOMER', 'ADMIN', 'FAT', 'SUPERADMIN'],
  OPERATIONS: ['FISIOTERAPIS', 'ADMIN', 'SUPERADMIN'],
  AGGREGATE: ['MANAGEMENT', 'ADMIN', 'SUPERADMIN'],
};

@Injectable()
export class AccessDomainGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const domain = this.reflector.getAllAndOverride<AccessDomain>(ACCESS_DOMAIN_KEY, [
      context.getHandler(), context.getClass(),
    ]);
    if (!domain) return true;
    const user = context.switchToHttp().getRequest().user as AuthPrincipal | undefined;
    if (!user || !grants[domain].includes(user.role)) throw new ForbiddenException();
    return true;
  }
}
