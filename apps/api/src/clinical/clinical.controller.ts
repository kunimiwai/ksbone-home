import {
  Body,
  Controller,
  Get,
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
  CreateAssessmentDto,
  CreateEncounterDto,
  CreateProgressDto,
  UpdateEncounterStatusDto,
} from './clinical.dto';
import { ClinicalService } from './clinical.service';

@Controller('encounters')
export class ClinicalController {
  constructor(private service: ClinicalService) {}

  @Get('me/progress')
  @Roles('CUSTOMER')
  customerProgress(@CurrentUser() user: AuthPrincipal) {
    return this.service.customerProgress(user);
  }

  @Post()
  @Roles('FISIOTERAPIS')
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateEncounterDto) {
    return this.service.create(user, dto);
  }

  @Get()
  @Roles('FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  list(@CurrentUser() user: AuthPrincipal) {
    return this.service.list(user);
  }

  @Get(':id')
  @Roles('FISIOTERAPIS', 'ADMIN', 'SUPERADMIN')
  getOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getOne(user, id);
  }

  @Post(':id/assessments')
  @Roles('FISIOTERAPIS')
  addAssessment(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAssessmentDto,
  ) {
    return this.service.addAssessment(user, id, dto);
  }

  @Post(':id/progress')
  @Roles('FISIOTERAPIS')
  addProgress(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateProgressDto,
  ) {
    return this.service.addProgress(user, id, dto);
  }

  @Patch(':id/status')
  @Roles('FISIOTERAPIS')
  @HttpCode(200)
  updateStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEncounterStatusDto,
  ) {
    return this.service.updateStatus(user, id, dto);
  }

  @Post(':id/release')
  @Roles('FISIOTERAPIS')
  @HttpCode(200)
  release(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.releaseToCustomer(user, id);
  }
}
