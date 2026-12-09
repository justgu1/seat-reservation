import type { Event, EventRepository } from '@seat/core';
import type { Db, UUID } from 'mongodb';
import { parseUuid } from './ids';
import { ScopedCollection } from './scoped-collection';

interface EventDocument {
  _id: UUID;
  name: string;
  startsAt: Date;
  rows: number;
  seatsPerRow: number;
  version: number;
}

export class MongoEventRepository implements EventRepository {
  private readonly events: ScopedCollection<EventDocument>;

  constructor(db: Db) {
    this.events = ScopedCollection.open(db, 'events');
  }

  async insert(event: Event): Promise<void> {
    const { id, ...rest } = event;
    const _id = parseUuid(id);
    if (!_id) throw new Error(`Not a UUID: ${id}`);
    await this.events.insertOne({ _id, ...rest });
  }

  async findById(id: string): Promise<Event | null> {
    const _id = parseUuid(id);
    const doc = _id && (await this.events.findOne({ _id }));
    if (!doc) return null;
    const { _id: uuid, ...rest } = doc;
    return { id: uuid.toHexString(), ...rest };
  }
}
