import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';

import { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { UpdateRoleDto, UpdateStatusDto } from './users.dto';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private users: UsersService) {}

  @Get('therapists')
  @Roles('ADMIN', 'SUPERADMIN')
  listActiveTherapists(@CurrentUser() user: AuthPrincipal) {
    return this.users.listActiveTherapists(user);
  }

  @Patch(':id/role')
  @Roles('ADMIN', 'SUPERADMIN')
  changeRole(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.users.changeRole(user, id, dto.role);
  }

  @Patch(':id/status')
  @Roles('ADMIN', 'SUPERADMIN')
  changeStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStatusDto,
  ) {
    return this.users.changeStatus(user, id, dto.status);
  }
}
