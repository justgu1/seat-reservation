import { DomainError } from '../errors';
import type { Event } from './event';
import type { EventRepository, SeatRepository } from './ports';
import { type EventView, toEventView } from './views';

/** Shared by the queries: an event that is not there, whatever the id looked like. */
export async function requireEvent(events: EventRepository, id: string): Promise<Event> {
  const event = await events.findById(id);
  if (!event) throw new DomainError('NOT_FOUND', 'Evento não encontrado');
  return event;
}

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
