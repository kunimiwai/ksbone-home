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
  CompleteRefundDto,
  CreatePaymentDto,
  CreatePaymentMethodDto,
  CreateRefundDto,
  ListPaymentsQueryDto,
  ListRefundsQueryDto,
  PaymentReportQueryDto,
  RejectRefundDto,
  RejectSubmissionDto,
  SubmitPaymentDto,
  UpdateFinancePolicyDto,
  UpdatePaymentMethodDto,
} from './payments.dto';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private service: PaymentsService) {}

  @Get('methods')
  @Roles('CUSTOMER', 'FAT', 'ADMIN', 'SUPERADMIN')
  listMethods(@CurrentUser() user: AuthPrincipal) {
    return this.service.listMethods(user);
  }

  @Post('methods')
  @Roles('FAT')
  createMethod(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreatePaymentMethodDto,
  ) {
    return this.service.createMethod(user, dto);
  }

  @Patch('methods/:id')
  @Roles('FAT')
  updateMethod(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePaymentMethodDto,
  ) {
    return this.service.updateMethod(user, id, dto);
  }

  @Get('finance-policy')
  @Roles('FAT')
  getFinancePolicy(@CurrentUser() user: AuthPrincipal) {
    return this.service.getFinancePolicy(user);
  }

  @Patch('finance-policy')
  @Roles('FAT')
  updateFinancePolicy(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: UpdateFinancePolicyDto,
  ) {
    return this.service.updateFinancePolicy(user, dto);
  }

  @Get('reports/summary')
  @Roles('FAT', 'MANAGEMENT')
  report(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: PaymentReportQueryDto,
  ) {
    return this.service.report(user, query);
  }

  @Get('refunds')
  @Roles('FAT', 'CUSTOMER')
  listRefunds(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListRefundsQueryDto,
  ) {
    return this.service.listRefunds(user, query);
  }

  @Get('refunds/:id')
  @Roles('FAT', 'CUSTOMER')
  getRefund(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getRefund(user, id);
  }

  @Post('refunds/:id/approve')
  @Roles('FAT', 'ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  approveRefund(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.approveRefund(user, id);
  }

  @Post('refunds/:id/reject')
  @Roles('FAT', 'ADMIN', 'SUPERADMIN')
  @HttpCode(200)
  rejectRefund(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectRefundDto,
  ) {
    return this.service.rejectRefund(user, id, dto);
  }

  @Post('refunds/:id/process')
  @Roles('FAT')
  @HttpCode(200)
  processRefund(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.processRefund(user, id);
  }

  @Post('refunds/:id/complete')
  @Roles('FAT')
  @HttpCode(200)
  completeRefund(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteRefundDto,
  ) {
    return this.service.completeRefund(user, id, dto);
  }

  @Post('submissions/:id/verify')
  @Roles('FAT')
  @HttpCode(200)
  verifySubmission(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.verifySubmission(user, id);
  }

  @Post('submissions/:id/reject')
  @Roles('FAT')
  @HttpCode(200)
  rejectSubmission(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectSubmissionDto,
  ) {
    return this.service.rejectSubmission(user, id, dto);
  }

  @Post()
  @Roles('CUSTOMER')
  create(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.create(user, dto, idempotencyKey);
  }

  @Get()
  @Roles('CUSTOMER', 'FAT', 'ADMIN', 'SUPERADMIN')
  list(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListPaymentsQueryDto,
  ) {
    return this.service.list(user, query);
  }

  @Get(':id')
  @Roles('CUSTOMER', 'FAT', 'ADMIN', 'SUPERADMIN')
  getOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getOne(user, id);
  }

  @Post(':id/submissions')
  @Roles('CUSTOMER')
  submit(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.submit(user, id, dto, idempotencyKey);
  }

  @Post(':id/refunds')
  @Roles('CUSTOMER', 'FAT')
  createRefund(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRefundDto,
  ) {
    return this.service.createRefund(user, id, dto);
  }
}
