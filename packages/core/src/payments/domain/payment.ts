import { CONFIRMED, PAYMENT_DECLINED, type Resolution } from '../../reservations/domain/resolution';

/** The gateway could not answer now (timeout, 5xx): trying again later may work. */
export class TransientPaymentError extends Error {
  constructor() {
    super('transient payment failure');
    this.name = 'TransientPaymentError';
  }
}

/**
 * The gateway adapter could not reach storage of ours: not an answer of the provider, so it
 * spends no retry and the delivery is given back.
 */
export class GatewayStorageError extends Error {
  constructor(cause: unknown) {
    super('payment gateway storage unavailable', { cause });
    this.name = 'GatewayStorageError';
  }
}

/** The gateway's final answer. A temporary failure is not an outcome. */
export type PaymentOutcome = 'APPROVED' | 'DECLINED';

/** An approval confirms the reservation; a Payment decline cancels it for good. */
export function resolutionOf(outcome: PaymentOutcome): Resolution {
  return outcome === 'APPROVED' ? CONFIRMED : PAYMENT_DECLINED;
}
