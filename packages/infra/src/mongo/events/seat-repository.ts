import type { Seat, SeatCounters, SeatRepository, SeatStatus } from '@seat/core';
import type { Db, UUID } from 'mongodb';
import { toUuid } from '../ids';
import { ScopedCollection } from '../scoped-collection';

interface SeatDocument {
  eventId: UUID;
  seatId: string;
  row: string;
  number: number;
  status: SeatStatus;
  reservationId: UUID | null;
}

export class MongoSeatRepository implements SeatRepository {
  private readonly seats: ScopedCollection<SeatDocument>;

  constructor(db: Db) {
    this.seats = ScopedCollection.open(db, 'seats');
  }

  async insertMany(seats: Seat[]): Promise<void> {
    await this.seats.insertMany(
      seats.map((seat) => ({
        ...seat,
        eventId: toUuid(seat.eventId),
        reservationId: seat.reservationId === null ? null : toUuid(seat.reservationId),
      })),
    );
  }

  async hold(eventId: string, seatIds: string[], reservationId: string): Promise<string[]> {
    const requested = { eventId: toUuid(eventId), seatId: { $in: seatIds } };
    const heldNow = await this.seats.updateMany(
      { ...requested, status: 'AVAILABLE' },
      { $set: { status: 'HELD', reservationId: toUuid(reservationId) } },
    );
    if (heldNow === seatIds.length) return [];
    // The transaction reads its own writes: what carries this reservation is what was held.
    const heldByThis = await this.seats
      .find({ ...requested, reservationId: toUuid(reservationId) })
      .toArray();
    const held = new Set(heldByThis.map((seat) => seat.seatId));
    return seatIds.filter((seatId) => !held.has(seatId));
  }

  async sell(reservationId: string): Promise<void> {
    await this.seats.updateMany(
      { reservationId: toUuid(reservationId), status: 'HELD' },
      { $set: { status: 'SOLD' } },
    );
  }

  async release(reservationId: string): Promise<void> {
    await this.seats.updateMany(
      { reservationId: toUuid(reservationId), status: 'HELD' },
      { $set: { status: 'AVAILABLE', reservationId: null } },
    );
  }

  async countersOf(eventId: string): Promise<SeatCounters> {
    const groups = await this.seats.aggregate<{ _id: SeatStatus; count: number }>([
      { $match: { eventId: toUuid(eventId) } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const count = (status: SeatStatus) => groups.find((g) => g._id === status)?.count ?? 0;
    const [available, held, sold] = [count('AVAILABLE'), count('HELD'), count('SOLD')];
    return { total: available + held + sold, available, held, sold };
  }

  async listOf(eventId: string): Promise<Seat[]> {
    const docs = await this.seats
      .find({ eventId: toUuid(eventId) })
      .sort({ row: 1, number: 1 })
      .toArray();
    return docs.map((doc) => ({
      eventId: doc.eventId.toHexString(),
      seatId: doc.seatId,
      row: doc.row,
      number: doc.number,
      status: doc.status,
      reservationId: doc.reservationId?.toHexString() ?? null,
    }));
  }
}
