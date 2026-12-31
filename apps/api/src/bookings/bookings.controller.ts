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
  Query,
} from '@nestjs/common';

import { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import {
  AssignBookingDto,
  CreateBookingDto,
  RescheduleBookingDto,
  ScheduleCreateDto,
  ScheduleUpdateDto,
  ScheduleFilterDto,
  TherapistWorkHoursDto,
  TherapistAvailabilityDto,
  TherapistBlockedScheduleDto,
  TherapistTimeOffDto,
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

  // ============================================================
  // Phase 6.1: Scheduling CRUD endpoints
  // ============================================================

  @Post('schedules')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(201)
  createSchedule(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ScheduleCreateDto,
  ) {
    return this.service.createSchedule(user, dto);
  }

  @Get('schedules')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  getSchedules(
    @CurrentUser() user: AuthPrincipal,
    @Query() filter: ScheduleFilterDto,
  ) {
    return this.service.getSchedules(filter);
  }

  @Get('schedules/:id')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  getSchedule(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getSchedules({ serviceId: id });
  }

  @Patch('schedules/:id')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  updateSchedule(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleUpdateDto,
  ) {
    return this.service.updateSchedule(id, dto);
  }

  // ============================================================
  // Phase 6.1: Therapist Work Hours endpoints
  // ============================================================

  @Get('therapists/:id/work-hours')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  getTherapistWorkHours(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) therapistId: string,
  ) {
    return this.service.getTherapistWorkHours(therapistId);
  }

  @Post('therapists/:id/work-hours')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(201)
  setTherapistWorkHours(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) therapistId: string,
    @Body() dto: TherapistWorkHoursDto,
  ) {
    return this.service.setTherapistWorkHours(therapistId, dto);
  }

  // ============================================================
  // Phase 6.1: Therapist Availability endpoints
  // ============================================================

  @Post('therapists/:id/availability')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(201)
  setTherapistAvailability(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) therapistId: string,
    @Body() dto: TherapistAvailabilityDto,
  ) {
    return this.service.setTherapistAvailability(therapistId, dto);
  }

  // ============================================================
  // Phase 6.1: Blocked Schedule endpoints
  // ============================================================

  @Post('therapists/:id/blocked-schedule')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(201)
  addBlockedSchedule(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) therapistId: string,
    @Body() dto: TherapistBlockedScheduleDto,
  ) {
    return this.service.addBlockedSchedule(therapistId, dto);
  }

  // ============================================================
  // Phase 6.1: Time Off endpoints
  // ============================================================

  @Post('therapists/:id/time-off')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(201)
  addTherapistTimeOff(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) therapistId: string,
    @Body() dto: TherapistTimeOffDto,
  ) {
    return this.service.addTherapistTimeOff(therapistId, dto);
  }

  // ============================================================
  // Phase 6.1: Schedule Time Slot endpoints
  // ============================================================

  @Get('schedules/:id/timeslots')
  @Roles('ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  getScheduleTimeSlots(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) scheduleId: string,
  ) {
    return this.service.getScheduleTimeSlots(scheduleId);
  }
}