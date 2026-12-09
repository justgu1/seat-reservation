import type { Seat, SeatCounters } from '../domain/event';

export interface SeatRepository {
  /** Must run inside `UnitOfWork.run`. */
  insertMany(seats: Seat[]): Promise<void>;
  countersOf(eventId: string): Promise<SeatCounters>;
  /** In natural order: `A1`, `A2`, … `A10`, `B1`. */
  listOf(eventId: string): Promise<Seat[]>;
}
