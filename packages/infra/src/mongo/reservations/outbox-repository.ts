import type { OutboxRepository, ReservationCreated } from '@seat/core';
import type { Db, UUID } from 'mongodb';
import { toUuid } from '../ids';
import { ScopedCollection } from '../scoped-collection';

interface OutboxDocument {
  _id: UUID;
  type: ReservationCreated['type'];
  reservationId: UUID;
  eventId: UUID;
  traceparent: string | null;
  createdAt: Date;
  /** Nobody else claims the message until then; `null` when it is free. */
  leaseUntil: Date | null;
  publishedAt: Date | null;
}

/** Short: the export of every metric of the worker waits for the answer. */
const BACKLOG_TIMEOUT_MS = 2000;

/** The messages still to be published. */
export interface OutboxBacklog {
  backlog(): Promise<{ count: number; oldest: Date | null }>;
}

function toMessage({
  _id,
  type,
  reservationId,
  eventId,
  traceparent,
  createdAt,
}: OutboxDocument): ReservationCreated {
  return {
    id: _id.toHexString(),
    type,
    reservationId: reservationId.toHexString(),
    eventId: eventId.toHexString(),
    traceparent,
    createdAt,
  };
}

export class MongoOutboxRepository implements OutboxRepository, OutboxBacklog {
  private readonly outbox: ScopedCollection<OutboxDocument>;

  constructor(db: Db) {
    this.outbox = ScopedCollection.open(db, 'outbox');
  }

  async add({ id, reservationId, eventId, ...rest }: ReservationCreated): Promise<void> {
    await this.outbox.insertOne({
      _id: toUuid(id),
      reservationId: toUuid(reservationId),
      eventId: toUuid(eventId),
      ...rest,
      leaseUntil: null,
      publishedAt: null,
    });
  }

  async claimNext(now: Date, leaseMs: number): Promise<ReservationCreated | null> {
    const claimed = await this.outbox.claimOne(
      { publishedAt: null, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
      { $set: { leaseUntil: new Date(now.getTime() + leaseMs) } },
      { createdAt: 1 },
    );
    return claimed && toMessage(claimed);
  }

  async backlog(): Promise<{ count: number; oldest: Date | null }> {
    const [found] = await this.outbox.aggregate<{ count: number; oldest: Date }>(
      [
        { $match: { publishedAt: null } },
        { $group: { _id: null, count: { $sum: 1 }, oldest: { $min: '$createdAt' } } },
      ],
      AbortSignal.timeout(BACKLOG_TIMEOUT_MS),
    );
    return found ?? { count: 0, oldest: null };
  }

  async markPublished(id: string, at: Date): Promise<void> {
    await this.outbox.updateOneAtomic(
      { _id: toUuid(id) },
      { $set: { publishedAt: at, leaseUntil: null } },
    );
  }

  async release(id: string): Promise<void> {
    await this.outbox.updateOneAtomic(
      { _id: toUuid(id), publishedAt: null },
      { $set: { leaseUntil: null } },
    );
  }
}
