import type { Event } from '../domain/event';

export interface EventRepository {
  /** Must run inside `UnitOfWork.run`. */
  insert(event: Event): Promise<void>;
  /** `null` for an unknown id and for one that cannot be an id. */
  findById(id: string): Promise<Event | null>;
}
