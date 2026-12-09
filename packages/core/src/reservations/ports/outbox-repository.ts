import type { ReservationCreated } from '../domain/reservation';

export interface OutboxRepository {
  /** Must run inside `UnitOfWork.run`, so the message exists only if the reservation does. */
  add(message: ReservationCreated): Promise<void>;
  /**
   * Takes the oldest message that is unpublished and not leased, leasing it for `leaseMs`: no
   * other claim gets it until the lease runs out. `null` when there is none. Atomic, and not
   * part of any transaction.
   */
  claimNext(now: Date, leaseMs: number): Promise<ReservationCreated | null>;
  /** After the broker confirmed it. */
  markPublished(id: string, at: Date): Promise<void>;
  /** Gives the lease back, so the message is claimed again at once. */
  release(id: string): Promise<void>;
}
