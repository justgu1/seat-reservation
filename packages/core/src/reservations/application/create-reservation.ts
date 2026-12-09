import { eventHasSeat } from '../../events/domain/event';
import { requireEvent } from '../../events/application/require-event';
import type { EventRepository } from '../../events/ports/event-repository';
import type { SeatRepository } from '../../events/ports/seat-repository';
import type { Clock } from '../../shared/clock';
import { DomainError } from '../../shared/errors';
import type { IdGenerator } from '../../shared/id-generator';
import type { UnitOfWork } from '../../shared/unit-of-work';
import { newReservation, type ReservationRequest, reservationCreated } from '../domain/reservation';
import type { OutboxRepository } from '../ports/outbox-repository';
import type { ReservationRepository } from '../ports/reservation-repository';
import { type ReservationView, toReservationView } from './views';

export interface CreateReservationDeps {
  unitOfWork: UnitOfWork;
  events: EventRepository;
  seats: SeatRepository;
  reservations: ReservationRepository;
  outbox: OutboxRepository;
  ids: IdGenerator;
  clock: Clock;
  holdTtlSeconds: number;
}

export class CreateReservation {
  constructor(private readonly deps: CreateReservationDeps) {}

  /** All the seats are held for the new reservation, or none: any failure rolls everything back. */
  async execute(request: ReservationRequest): Promise<ReservationView> {
    const { unitOfWork, events, seats, reservations, outbox, ids, clock, holdTtlSeconds } =
      this.deps;
    // Outside the transaction on purpose: an event's seat layout never changes after creation
    // and events are never deleted, so nothing can move between this check and the hold.
    const event = await requireEvent(events, request.eventId);
    const unknown = request.seatIds.find((seatId) => !eventHasSeat(event, seatId));
    if (unknown) throw new DomainError('VALIDATION_ERROR', `Assento ${unknown} não existe`);

    return unitOfWork.run(async () => {
      const reservation = newReservation(ids.next(), request, clock.now(), holdTtlSeconds);
      const [unavailable] = await seats.hold(event.id, request.seatIds, reservation.id);
      if (unavailable)
        throw new DomainError('SEAT_UNAVAILABLE', `Assento ${unavailable} indisponível`);
      await reservations.insert(reservation);
      await outbox.add(reservationCreated(ids.next(), reservation));
      return toReservationView(reservation);
    });
  }
}
