import { createHash } from 'node:crypto';

export type ReservationStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED';
export type CancellationReason = 'PAYMENT_DECLINED' | 'RETRIES_EXHAUSTED' | 'HOLD_EXPIRED';

export interface Reservation {
  id: string;
  eventId: string;
  seatIds: string[];
  status: ReservationStatus;
  createdAt: Date;
  updatedAt: Date;
  /** Hard ceiling of the hold, counted from `createdAt`. */
  expiresAt: Date;
  cancellationReason: CancellationReason | null;
  /** W3C trace context of the request that created it; `null` when the caller sent none. */
  traceparent: string | null;
  /** How many times its payment was attempted. Kept for the operator: retries do not read it. */
  paymentAttempts: number;
  /** When an approval that came after the cancellation was discarded; a refund would be due. */
  approvalDiscardedAt: Date | null;
}

export interface ReservationRequest {
  eventId: string;
  seatIds: string[];
  traceparent: string | null;
}

/** What tells the worker a reservation is waiting for payment. */
export interface ReservationCreated {
  id: string;
  type: 'ReservationCreated';
  reservationId: string;
  eventId: string;
  traceparent: string | null;
  createdAt: Date;
}

export const MAX_SEATS_PER_RESERVATION = 6;

export function newReservation(
  id: string,
  request: ReservationRequest,
  now: Date,
  holdTtlSeconds: number,
): Reservation {
  return {
    id,
    ...request,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + holdTtlSeconds * 1000),
    cancellationReason: null,
    paymentAttempts: 0,
    approvalDiscardedAt: null,
  };
}

export function reservationCreated(
  id: string,
  { id: reservationId, eventId, traceparent, createdAt }: Reservation,
): ReservationCreated {
  return { id, type: 'ReservationCreated', reservationId, eventId, traceparent, createdAt };
}

/** What makes two requests "the same" for an Idempotency Key: the event and the set of seats. */
export function requestFingerprint({ eventId, seatIds }: ReservationRequest): string {
  const canonical = JSON.stringify([eventId, [...seatIds].sort()]);
  return createHash('sha256').update(canonical).digest('hex');
}
