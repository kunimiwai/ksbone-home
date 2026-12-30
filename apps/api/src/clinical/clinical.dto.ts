import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateEncounterDto {
  @IsUUID()
  bookingId!: string;
}

export class CreateAssessmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  chiefComplaint?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  relevantHistory?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  examinationFindings?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  rehabilitationGoals?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  planAndInterventions?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  outcomeEvaluation?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string | null;
}

export class CreateProgressDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  sessionSummary!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  followUp?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string | null;
}

export class UpdateEncounterStatusDto {
  @IsIn(['COMPLETED', 'CANCELLED'])
  status!: 'COMPLETED' | 'CANCELLED';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}
