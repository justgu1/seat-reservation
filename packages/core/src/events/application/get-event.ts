import type { EventRepository } from '../ports/event-repository';
import type { SeatRepository } from '../ports/seat-repository';
import { requireEvent } from './require-event';
import { type EventView, toEventView } from './views';

export class GetEvent {
  constructor(
    private readonly events: EventRepository,
    private readonly seats: SeatRepository,
  ) {}

  async execute(id: string): Promise<EventView> {
    const event = await requireEvent(this.events, id);
    return toEventView(event, await this.seats.countersOf(event.id));
  }
}
