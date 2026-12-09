import { DomainError } from '../errors';
import type { Event } from './event';
import type { EventRepository } from './ports';

/** Shared by the queries: an event that is not there, whatever the id looked like. */
export async function requireEvent(events: EventRepository, id: string): Promise<Event> {
  const event = await events.findById(id);
  if (!event) throw new DomainError('NOT_FOUND', 'Evento não encontrado');
  return event;
}
