import type { Event, SeatCounters, SeatStatus } from '../domain/event';

export interface EventView {
  id: string;
  name: string;
  startsAt: Date;
  version: number;
  seats: SeatCounters;
}

export interface SeatView {
  id: string;
  status: SeatStatus;
  reservationId: string | null;
}

export function toEventView(event: Event, seats: SeatCounters): EventView {
  const { id, name, startsAt, version } = event;
  return { id, name, startsAt, version, seats };
}
