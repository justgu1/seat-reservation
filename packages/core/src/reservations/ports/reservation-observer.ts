import type { Reservation } from '../domain/reservation';

/** Told of what happened to reservations, only once it is committed. Must not throw. */
export interface ReservationObserver {
  created(reservation: Reservation): void;
  /** A resend of an Idempotency Key was answered with the reservation it had already made. */
  replayed(): void;
  /**
   * The reservation left PENDING. `attempts` is how many payment attempts led to it; `null`
   * when no payment did (Hold expiration).
   */
  settled(reservation: Reservation, attempts: number | null): void;
}
