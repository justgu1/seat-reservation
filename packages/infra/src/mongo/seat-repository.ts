import type { Seat, SeatCounters, SeatRepository, SeatStatus } from '@seat/core';
import type { Db, UUID } from 'mongodb';
import { parseUuid } from './ids';
import { ScopedCollection } from './scoped-collection';

interface SeatDocument {
  eventId: UUID;
  seatId: string;
  row: string;
  number: number;
  status: SeatStatus;
  reservationId: UUID | null;
}

function toUuid(id: string): UUID {
  const uuid = parseUuid(id);
  if (!uuid) throw new Error(`Not a UUID: ${id}`);
  return uuid;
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
