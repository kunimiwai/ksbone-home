import { SetMetadata } from '@nestjs/common';
import { UserRole } from '@prisma/client';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
export const ALL_ROLES: UserRole[] = [
  'CUSTOMER',
  'FISIOTERAPIS',
  'ADMIN',
  'FAT',
  'MANAGEMENT',
  'SUPERADMIN',
];
