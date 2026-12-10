import { eventHasSeat } from '../../events/domain/event';
import { requireEvent } from '../../events/application/require-event';
import type { EventRepository } from '../../events/ports/event-repository';
import type { SeatRepository } from '../../events/ports/seat-repository';
import type { Clock } from '../../shared/clock';
import { DomainError } from '../../shared/errors';
import type { IdGenerator } from '../../shared/id-generator';
import type { UnitOfWork } from '../../shared/unit-of-work';
import {
  newReservation,
  type Reservation,
  type ReservationRequest,
  requestFingerprint,
  reservationCreated,
} from '../domain/reservation';
import {
  type IdempotencyKeyRepository,
  IdempotencyKeyTaken,
} from '../ports/idempotency-key-repository';
import type { ReservationObserver } from '../ports/reservation-observer';
import type { OutboxRepository } from '../ports/outbox-repository';
import type { ReservationRepository } from '../ports/reservation-repository';
import { type ReservationView, toReservationView } from './views';

export interface CreateReservationDeps {
  unitOfWork: UnitOfWork;
  events: EventRepository;
  seats: SeatRepository;
  reservations: ReservationRepository;
  idempotencyKeys: IdempotencyKeyRepository;
  outbox: OutboxRepository;
  observer: Pick<ReservationObserver, 'created' | 'replayed'>;
  ids: IdGenerator;
  clock: Clock;
  holdTtlSeconds: number;
}

export class CreateReservation {
  constructor(private readonly deps: CreateReservationDeps) {}

  /**
   * Checks in order: a key already used (the same reservation again, or 422), the event (404),
   * the seats (400, 409). Only a reservation that was created consumes the key.
   */
  async execute(request: ReservationRequest, idempotencyKey: string): Promise<ReservationView> {
    const fingerprint = requestFingerprint(request);
    const replay = await this.replay(idempotencyKey, fingerprint);
    if (replay) return replay;
    await this.requireKnownSeats(request);
    const raced = await this.refuseTaken(request, idempotencyKey, fingerprint);
    if (raced) return raced;
    try {
      const reservation = await this.reserve(request, idempotencyKey, fingerprint);
      this.deps.observer.created(reservation);
      return toReservationView(reservation);
    } catch (error) {
      if (!(error instanceof IdempotencyKeyTaken)) throw error;
      // Another request committed the key between our look and our write.
      const committed = await this.replay(idempotencyKey, fingerprint);
      if (committed) return committed;
      throw new DomainError('IDEMPOTENCY_KEY_IN_PROGRESS', 'Requisição em processamento');
    }
  }

  /** The reservation the key already made, as it is now; `null` when the key is free. */
  private async replay(key: string, fingerprint: string): Promise<ReservationView | null> {
    const stored = await this.deps.idempotencyKeys.find(key);
    if (!stored) return null;
    if (stored.fingerprint !== fingerprint) {
      throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chave já usada em outro pedido');
    }
    const reservation = await this.deps.reservations.findById(stored.reservationId);
    // Key and reservation commit together: a key without its reservation is damaged data, and
    // saying "in progress" for it would make the client retry for the whole TTL.
    if (!reservation) throw new Error(`Idempotency Key ${key} points to a missing reservation`);
    this.deps.observer.replayed();
    return toReservationView(reservation);
  }

  private async requireKnownSeats(request: ReservationRequest): Promise<void> {
    // Outside the transaction on purpose: an event's seat layout never changes after creation
    // and events are never deleted, so nothing can move between this check and the hold.
    const event = await requireEvent(this.deps.events, request.eventId);
    const unknown = request.seatIds.find((seatId) => !eventHasSeat(event, seatId));
    if (unknown) throw new DomainError('VALIDATION_ERROR', `Assento ${unknown} não existe`);
  }

  /**
   * The cheap refusal of a taken seat: under dispute most requests lose, and a transaction that
   * only rolls back costs writes and write conflicts. The hold inside the transaction is still
   * what guarantees the rule. A seat may be taken by this very request, sent twice: then the key
   * is committed with it, and the answer is the replay.
   */
  private async refuseTaken(
    { eventId, seatIds }: ReservationRequest,
    key: string,
    fingerprint: string,
  ): Promise<ReservationView | null> {
    const taken = await this.deps.seats.firstUnavailable(eventId, seatIds);
    if (!taken) return null;
    const replay = await this.replay(key, fingerprint);
    if (replay) return replay;
    throw unavailableSeat(taken);
  }

  /** All the seats are held for the new reservation, or none: any failure rolls everything back. */
  private reserve(
    request: ReservationRequest,
    key: string,
    fingerprint: string,
  ): Promise<Reservation> {
    const { unitOfWork, seats, reservations, idempotencyKeys, outbox, ids, clock } = this.deps;
    return unitOfWork.run(async () => {
      const reservation = newReservation(
        ids.next(),
        request,
        clock.now(),
        this.deps.holdTtlSeconds,
      );
      await idempotencyKeys.insert({
        key,
        fingerprint,
        reservationId: reservation.id,
        createdAt: reservation.createdAt,
      });
      const [unavailable] = await seats.hold(request.eventId, request.seatIds, reservation.id);
      if (unavailable) throw unavailableSeat(unavailable);
      await reservations.insert(reservation);
      await outbox.add(reservationCreated(ids.next(), reservation));
      return reservation;
    });
  }
}

function unavailableSeat(seatId: string): DomainError {
  return new DomainError('SEAT_UNAVAILABLE', `Assento ${seatId} indisponível`);
}
