import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { PAYMENT_GATEWAY, DisabledPaymentGateway } from './payment-gateway';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [AuthModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    DisabledPaymentGateway,
    { provide: PAYMENT_GATEWAY, useExisting: DisabledPaymentGateway },
  ],
  exports: [PAYMENT_GATEWAY, PaymentsService],
})
export class PaymentsModule {}
