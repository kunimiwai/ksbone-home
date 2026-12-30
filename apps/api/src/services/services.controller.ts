import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import {
  CreateServiceDto,
  ListServicesQueryDto,
  UpdateServiceDto,
} from './services.dto';
import { ServicesService } from './services.service';

@Controller('services')
export class ServicesController {
  constructor(private services: ServicesService) {}

  @Get()
  @Roles('CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListServicesQueryDto) {
    return this.services.list(user, query.includeInactive === 'true');
  }

  @Get(':id')
  @Roles('CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  getOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.services.getOne(user, id);
  }

  @Post()
  @Roles('ADMIN', 'SUPERADMIN')
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateServiceDto) {
    return this.services.create(user, dto);
  }

  @Patch(':id')
  @Roles('ADMIN', 'SUPERADMIN')
  update(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceDto,
  ) {
    return this.services.update(user, id, dto);
  }
}
