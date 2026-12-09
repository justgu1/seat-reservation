import type { PaymentOutcome } from '../domain/payment';

export interface PaymentGateway {
  /** Throws `TransientPaymentError` when it cannot answer now. The reservation id is the idempotency key a real gateway would receive. */
  charge(reservationId: string): Promise<PaymentOutcome>;
}
