import { UserRole, UserStatus } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class UpdateRoleDto {
  @IsEnum(UserRole)
  role!: UserRole;
}

export class UpdateStatusDto {
  @IsEnum(UserStatus)
  status!: UserStatus;
}
