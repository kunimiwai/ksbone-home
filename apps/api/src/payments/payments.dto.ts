import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaymentStatus, RefundStatus, UserRole } from '@prisma/client';

export class UpdateFinancePolicyDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(3)
  @IsIn(['FAT', 'ADMIN', 'SUPERADMIN'], { each: true })
  refundApproverRoles!: UserRole[];
}

export class CreatePaymentDto {
  @IsUUID()
  bookingId!: string;
}

export class SubmitPaymentDto {
  @IsUUID()
  methodId!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  reference!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  proofReference?: string;
}

export class RejectSubmissionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class CreateRefundDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  amountIdr!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RejectRefundDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class CompleteRefundDto {
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  reference!: string;
}

export class CreatePaymentMethodDto {
  @IsString()
  @Matches(/^[A-Z0-9_]{3,40}$/)
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  instructions!: string;

  @IsOptional()
  @IsBoolean()
  requiresProof?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdatePaymentMethodDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  instructions?: string;

  @IsOptional()
  @IsBoolean()
  requiresProof?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ListPaymentsQueryDto {
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsUUID()
  methodId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  reference?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ListRefundsQueryDto {
  @IsOptional()
  @IsEnum(RefundStatus)
  status?: RefundStatus;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class PaymentReportQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;
}
