import { buildSeats, countersOfNewEvent, type EventDraft, newEvent } from './event';
import type { EventRepository, IdGenerator, SeatRepository, UnitOfWork } from './ports';
import { type EventView, toEventView } from './views';

export class CreateEvent {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly events: EventRepository,
    private readonly seats: SeatRepository,
    private readonly ids: IdGenerator,
  ) {}

  /** `id` is only given by the seed, which needs a stable one. */
  async execute(draft: EventDraft, id: string = this.ids.next()): Promise<EventView> {
    const event = newEvent(id, draft);
    const seats = buildSeats(id, draft.rows, draft.seatsPerRow);
    await this.unitOfWork.run(async () => {
      await this.events.insert(event);
      await this.seats.insertMany(seats);
    });
    return toEventView(event, countersOfNewEvent(draft));
  }
}
