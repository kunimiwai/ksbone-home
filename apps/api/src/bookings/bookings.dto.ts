import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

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
