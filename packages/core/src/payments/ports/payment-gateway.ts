import type { PaymentOutcome } from '../domain/payment';

export interface PaymentGateway {
  /**
   * Charges once per reservation: the id is the idempotency key, and asking again gets the same
   * final answer. Throws `TransientPaymentError` when it cannot answer now.
   */
  charge(reservationId: string): Promise<PaymentOutcome>;
  /** The final answer of the charge already made, without charging; `null` when there is none. */
  find(reservationId: string): Promise<PaymentOutcome | null>;
}
