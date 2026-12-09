import type { Reservation } from '../domain/reservation';
import type { Resolution } from '../domain/resolution';

export interface ReservationRepository {
  /** Must run inside `UnitOfWork.run`. */
  insert(reservation: Reservation): Promise<void>;
  /** `null` for an unknown id and for one that cannot be an id. */
  findById(id: string): Promise<Reservation | null>;
  /**
   * Moves the reservation out of PENDING, only if it is still PENDING, and returns it as it
   * became; `null` when it had already ended. Inside `UnitOfWork.run`.
   */
  resolve(id: string, resolution: Resolution, at: Date): Promise<Reservation | null>;
  /**
   * Counts one more payment attempt, only if still PENDING: the reservation with it counted, or
   * `null` when it is not PENDING or there is none. Atomic, and not part of any transaction.
   */
  startPaymentAttempt(id: string): Promise<Reservation | null>;
  /** `true` for the one call that records it: a CANCELLED reservation, not yet marked. Atomic. */
  markApprovalDiscarded(id: string, at: Date): Promise<boolean>;
  /** Ids of PENDING reservations whose hold ended by `now`, the oldest first, at most `limit`. */
  findExpiredPending(now: Date, limit: number): Promise<string[]>;
}
