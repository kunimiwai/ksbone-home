import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export type GatewayChargeInput = {
  paymentId: string;
  amountIdr: number;
  currency: string;
  idempotencyKey: string;
};

export type GatewayChargeResult = {
  providerReference: string;
  status: 'PENDING' | 'FAILED';
};

export type GatewayWebhookEvent = {
  eventId: string;
  type: 'PAYMENT_VERIFIED' | 'PAYMENT_FAILED';
  providerReference: string;
  amountIdr: number;
  currency: string;
};

export type GatewayWebhookInput = {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
};

/**
 * Provider adapter boundary. A concrete adapter must verify webhook
 * signatures against the raw body, reject replayed event ids, and never mark
 * a payment as verified from a client-supplied callback payload.
 */
export interface PaymentGatewayAdapter {
  readonly provider: string;
  createCharge(input: GatewayChargeInput): Promise<GatewayChargeResult>;
  verifyWebhook(input: GatewayWebhookInput): Promise<GatewayWebhookEvent>;
}

@Injectable()
export class DisabledPaymentGateway implements PaymentGatewayAdapter {
  readonly provider = 'disabled';

  private fail(): never {
    throw new ServiceUnavailableException(
      'Gateway pembayaran belum dikonfigurasi',
    );
  }

  async createCharge(): Promise<GatewayChargeResult> {
    return this.fail();
  }

  async verifyWebhook(): Promise<GatewayWebhookEvent> {
    return this.fail();
  }
}
