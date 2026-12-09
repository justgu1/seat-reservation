import type {
  CancellationReason,
  Reservation,
  ReservationRepository,
  Resolution,
  ReservationStatus,
} from '@seat/core';
import type { Db, UUID } from 'mongodb';
import { parseUuid, toUuid } from '../ids';
import { ScopedCollection } from '../scoped-collection';

interface ReservationDocument {
  _id: UUID;
  eventId: UUID;
  seatIds: string[];
  status: ReservationStatus;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  cancellationReason: CancellationReason | null;
  traceparent: string | null;
  paymentAttempts: number;
  approvalDiscardedAt: Date | null;
}

function toReservation({ _id, eventId, ...rest }: ReservationDocument): Reservation {
  return { id: _id.toHexString(), eventId: eventId.toHexString(), ...rest };
}

export class MongoReservationRepository implements ReservationRepository {
  private readonly reservations: ScopedCollection<ReservationDocument>;

  constructor(db: Db) {
    this.reservations = ScopedCollection.open(db, 'reservations');
  }

  async insert({ id, eventId, ...rest }: Reservation): Promise<void> {
    await this.reservations.insertOne({ _id: toUuid(id), eventId: toUuid(eventId), ...rest });
  }

  async findById(id: string): Promise<Reservation | null> {
    const _id = parseUuid(id);
    const doc = _id && (await this.reservations.findOne({ _id }));
    return doc ? toReservation(doc) : null;
  }

  async resolve(id: string, resolution: Resolution, at: Date): Promise<Reservation | null> {
    const doc = await this.reservations.findOneAndUpdate(
      { _id: toUuid(id), status: 'PENDING' },
      {
        $set: {
          status: resolution.status,
          cancellationReason: resolution.status === 'CANCELLED' ? resolution.reason : null,
          updatedAt: at,
        },
      },
    );
    return doc && toReservation(doc);
  }

  async startPaymentAttempt(id: string): Promise<Reservation | null> {
    const _id = parseUuid(id);
    const doc =
      _id &&
      (await this.reservations.claimOne(
        { _id, status: 'PENDING' },
        { $inc: { paymentAttempts: 1 } },
        { _id: 1 },
      ));
    return doc ? toReservation(doc) : null;
  }

  async markApprovalDiscarded(id: string, at: Date): Promise<boolean> {
    return this.reservations.updateOneAtomic(
      { _id: toUuid(id), status: 'CANCELLED', approvalDiscardedAt: null },
      { $set: { approvalDiscardedAt: at } },
    );
  }

  async findExpiredPending(now: Date, limit: number): Promise<string[]> {
    const expired = await this.reservations
      .find({ status: 'PENDING', expiresAt: { $lte: now } })
      .sort({ expiresAt: 1 })
      .limit(limit)
      .toArray();
    return expired.map(({ _id }) => _id.toHexString());
  }
}
