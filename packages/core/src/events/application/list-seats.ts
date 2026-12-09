import { requireEvent } from './require-event';
import type { EventRepository } from '../ports/event-repository';
import type { SeatRepository } from '../ports/seat-repository';
import type { SeatView } from './views';

export class ListSeats {
  constructor(
    private readonly events: EventRepository,
    private readonly seats: SeatRepository,
  ) {}

  async execute(eventId: string): Promise<SeatView[]> {
    await requireEvent(this.events, eventId);
    const seats = await this.seats.listOf(eventId);
    return seats.map(({ seatId, status, reservationId }) => ({
      id: seatId,
      status,
      reservationId,
    }));
  }
}
