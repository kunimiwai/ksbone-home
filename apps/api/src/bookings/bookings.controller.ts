import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';

import { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import {
  AssignBookingDto,
  CreateBookingDto,
  RescheduleBookingDto,
  UpdateBookingStatusDto,
} from './bookings.dto';
import { BookingsService } from './bookings.service';

@Controller('bookings')
export class BookingsController {
  constructor(private service: BookingsService) {}

  @Post()
  @Roles('CUSTOMER')
  create(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateBookingDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.create(user, dto, idempotencyKey);
  }

  @Get()
  @Roles('CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  list(@CurrentUser() user: AuthPrincipal) {
    return this.service.list(user);
  }

  @Get(':id')
  @Roles('CUSTOMER', 'FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  getOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getOne(user, id);
  }

  @Post(':id/cancel')
  @Roles('CUSTOMER', 'ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.cancel(user, id);
  }

  @Post(':id/reschedule')
  @Roles('CUSTOMER', 'ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  reschedule(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleBookingDto,
  ) {
    return this.service.reschedule(user, id, dto);
  }

  @Post(':id/assign')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  assign(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignBookingDto,
  ) {
    return this.service.assign(user, id, dto);
  }

  @Patch(':id/status')
  @Roles('FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  updateStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBookingStatusDto,
  ) {
    return this.service.updateStatus(user, id, dto);
  }
}
