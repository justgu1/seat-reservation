import type { Seat, SeatCounters } from '../domain/event';

export interface SeatRepository {
  /** Must run inside `UnitOfWork.run`. */
  insertMany(seats: Seat[]): Promise<void>;
  /**
   * Moves the seats from AVAILABLE to HELD for the reservation, in one conditional update.
   * Returns the requested seats that could not be held, in request order: empty when all were.
   * Seats already held stay so; the caller rolls the transaction back. Inside `UnitOfWork.run`.
   */
  hold(eventId: string, seatIds: string[], reservationId: string): Promise<string[]>;
  /** The first of the requested seats that is not AVAILABLE, in request order, if any. */
  firstUnavailable(eventId: string, seatIds: string[]): Promise<string | undefined>;
  /** HELD by the reservation → SOLD, for good. Inside `UnitOfWork.run`. */
  sell(reservationId: string): Promise<void>;
  /** HELD by the reservation → AVAILABLE, with no reservation. Inside `UnitOfWork.run`. */
  release(reservationId: string): Promise<void>;
  countersOf(eventId: string): Promise<SeatCounters>;
  /** In natural order: `A1`, `A2`, … `A10`, `B1`. */
  /** In natural order, with only what the map shows: it is read often, up to 2,600 seats a time. */
  listOf(eventId: string): Promise<Pick<Seat, 'seatId' | 'status' | 'reservationId'>[]>;
}
