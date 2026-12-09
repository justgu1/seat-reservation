import { DomainError } from '../../shared/errors';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { EventChanges } from '../domain/event';
import type { EventRepository } from '../ports/event-repository';
import type { SeatRepository } from '../ports/seat-repository';
import { requireEvent } from './require-event';
import { type EventView, toEventView } from './views';

export class UpdateEvent {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly events: EventRepository,
    private readonly seats: SeatRepository,
  ) {}

  /** Optimistic: the edit only lands on the version the caller read; no lock. */
  execute(id: string, expectedVersion: number, changes: EventChanges): Promise<EventView> {
    return this.unitOfWork.run(async () => {
      const updated = await this.events.updateIfVersion(id, expectedVersion, changes);
      if (updated) return toEventView(updated, await this.seats.countersOf(updated.id));
      // Nothing matched: either there is no such event (404) or it moved on (412).
      const current = await requireEvent(this.events, id);
      throw new DomainError('VERSION_MISMATCH', `Versão atual é ${String(current.version)}`);
    });
  }
}
