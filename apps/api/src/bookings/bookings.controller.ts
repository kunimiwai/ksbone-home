import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

import { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { BookingsService } from './bookings.service';

export class CreateBookingDto {
  @IsUUID()
  serviceId!: string;

  @IsDateString()
  scheduledAt!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(300)
  address!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

@Controller('bookings')
export class BookingsController {
  constructor(private service: BookingsService) {}

  @Post()
  @Roles('CUSTOMER')
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateBookingDto) {
    return this.service.create(user, dto);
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
}
