import { CONFIRMED, PAYMENT_DECLINED, type Resolution } from '../../reservations/domain/resolution';

/** The gateway could not answer now (timeout, 5xx): trying again later may work. */
export class TransientPaymentError extends Error {
  constructor() {
    super('transient payment failure');
    this.name = 'TransientPaymentError';
  }
}

/** The gateway's final answer. A temporary failure is not an outcome. */
export type PaymentOutcome = 'APPROVED' | 'DECLINED';

/** An approval confirms the reservation; a Payment decline cancels it for good. */
export function resolutionOf(outcome: PaymentOutcome): Resolution {
  return outcome === 'APPROVED' ? CONFIRMED : PAYMENT_DECLINED;
}
