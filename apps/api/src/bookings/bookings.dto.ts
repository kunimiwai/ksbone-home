import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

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

export class AssignBookingDto {
  @IsUUID()
  therapistId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RescheduleBookingDto {
  @IsDateString()
  scheduledAt!: string;
}

export class UpdateBookingStatusDto {
  @IsIn(['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'])
  status!: 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

// Phase 6.1: Scheduling & Workforce Management DTOs
// Validation handled in service layer; DTOs define structure only

export class ScheduleCreateDto {
  serviceId: string;
  therapistId?: string;
  dayOfWeek?: number; // 0=Sunday .. 6=Saturday
  startTime: string;
  endTime: string;
  timeZone?: string; // default: Asia/Jakarta
  bufferMinutes?: number; // default: 15
  isRecurring?: boolean; // default: true
  recurrenceRule?: string;
}

export class ScheduleUpdateDto {
  dayOfWeek?: number;
  startTime?: string;
  endTime?: string;
  timeZone?: string;
  bufferMinutes?: number;
  isRecurring?: boolean;
  recurrenceRule?: string;
}

export class ScheduleFilterDto {
  serviceId?: string;
  therapistId?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
}

export class TherapistWorkHoursDto {
  therapistId: string;
  dayOfWeek: number; // 0=Sunday .. 6=Saturday
  startTime: string;
  endTime: string;
  isActive?: boolean; // default: true
}

export class TherapistAvailabilityDto {
  therapistId: string;
  date: string;
  isAvailable?: boolean; // default: true
  startTime?: string;
  endTime?: string;
  reason?: string;
  notes?: string;
}

export class TherapistBlockedScheduleDto {
  therapistId: string;
  date: string;
  reason: string;
  notes?: string;
}

export class TherapistTimeOffDto {
  therapistId: string;
  startDate: string;
  endDate: string;
  reason: string;
  status?: string; // PENDING, APPROVED, REJECTED
}

export class ScheduleTimeSlotDto {
  scheduleId: string;
  date: string;
  startTime: string;
  endTime: string;
  status?: string; // AVAILABLE, BOOKED, BLOCKED, TIME_OFF, CANCELLED
  bookedById?: string;
  bookingId?: string;
  capacity?: number; // default: 1
  bookedCount?: number; // default: 0
}