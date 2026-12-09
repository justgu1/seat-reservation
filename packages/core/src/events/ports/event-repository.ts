import type { Event, EventChanges } from '../domain/event';

export interface EventRepository {
  /** Must run inside `UnitOfWork.run`. */
  insert(event: Event): Promise<void>;
  /**
   * Applies the changes and raises the version by 1 only if the stored version is still
   * `expectedVersion`, in one atomic step. `null` when nothing matched. Inside `UnitOfWork.run`.
   */
  updateIfVersion(
    id: string,
    expectedVersion: number,
    changes: EventChanges,
  ): Promise<Event | null>;
  /** `null` for an unknown id and for one that cannot be an id. */
  findById(id: string): Promise<Event | null>;
}
