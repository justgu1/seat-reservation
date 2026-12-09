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
  publishedAt: Date | null;
}

export class MongoOutboxRepository implements OutboxRepository {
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
      publishedAt: null,
    });
  }
}
