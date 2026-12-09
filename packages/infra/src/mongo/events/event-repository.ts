import type { Event, EventChanges, EventRepository } from '@seat/core';
import type { Db, UUID } from 'mongodb';
import { parseUuid, toUuid } from '../ids';
import { ScopedCollection } from '../scoped-collection';

interface EventDocument {
  _id: UUID;
  name: string;
  startsAt: Date;
  rows: number;
  seatsPerRow: number;
  version: number;
}

function toEvent({ _id, ...rest }: EventDocument): Event {
  return { id: _id.toHexString(), ...rest };
}

export class MongoEventRepository implements EventRepository {
  private readonly events: ScopedCollection<EventDocument>;

  constructor(db: Db) {
    this.events = ScopedCollection.open(db, 'events');
  }

  async insert(event: Event): Promise<void> {
    const { id, ...rest } = event;
    await this.events.insertOne({ _id: toUuid(id), ...rest });
  }

  async updateIfVersion(
    id: string,
    expectedVersion: number,
    changes: EventChanges,
  ): Promise<Event | null> {
    const _id = parseUuid(id);
    const $set: Partial<EventDocument> = {};
    if (changes.name !== undefined) $set.name = changes.name;
    if (changes.startsAt !== undefined) $set.startsAt = changes.startsAt;
    const doc =
      _id &&
      (await this.events.findOneAndUpdate(
        { _id, version: expectedVersion },
        Object.keys($set).length > 0 ? { $set, $inc: { version: 1 } } : { $inc: { version: 1 } },
      ));
    return doc ? toEvent(doc) : null;
  }

  async findById(id: string): Promise<Event | null> {
    const _id = parseUuid(id);
    const doc = _id && (await this.events.findOne({ _id }));
    return doc ? toEvent(doc) : null;
  }
}
