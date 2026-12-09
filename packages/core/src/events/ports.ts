import type { Event, Seat, SeatCounters } from './event';

export interface EventRepository {
  /** Must run inside `UnitOfWork.run`. */
  insert(event: Event): Promise<void>;
  /** `null` for an unknown id and for one that cannot be an id. */
  findById(id: string): Promise<Event | null>;
}

export interface SeatRepository {
  /** Must run inside `UnitOfWork.run`. */
  insertMany(seats: Seat[]): Promise<void>;
  countersOf(eventId: string): Promise<SeatCounters>;
  /** In natural order: `A1`, `A2`, … `A10`, `B1`. */
  listOf(eventId: string): Promise<Seat[]>;
}

export interface UnitOfWork {
  /** Everything the callback writes commits together or not at all. */
  run<T>(work: () => Promise<T>): Promise<T>;
}

export interface IdGenerator {
  next(): string;
}
