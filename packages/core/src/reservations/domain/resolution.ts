import type { CancellationReason } from './reservation';

/** How a PENDING reservation ends: the only transitions a reservation has. */
export type Resolution =
  { status: 'CONFIRMED' } | { status: 'CANCELLED'; reason: CancellationReason };

export const PAYMENT_DECLINED: Resolution = { status: 'CANCELLED', reason: 'PAYMENT_DECLINED' };
export const RETRIES_EXHAUSTED: Resolution = { status: 'CANCELLED', reason: 'RETRIES_EXHAUSTED' };
export const HOLD_EXPIRED: Resolution = { status: 'CANCELLED', reason: 'HOLD_EXPIRED' };
export const CONFIRMED: Resolution = { status: 'CONFIRMED' };
