import type { EventRepository, IdGenerator, SeatRepository, UnitOfWork } from '@seat/core';
import type { MongoClient } from 'mongodb';
import { MongoEventRepository } from './events/event-repository';
import { UuidV7Generator } from './ids';
import { MongoSeatRepository } from './events/seat-repository';
import { MongoUnitOfWork } from './unit-of-work';

export interface MongoAdapters {
  unitOfWork: UnitOfWork;
  events: EventRepository;
  seats: SeatRepository;
  ids: IdGenerator;
}

export function createMongoAdapters(client: MongoClient): MongoAdapters {
  const db = client.db();
  return {
    unitOfWork: new MongoUnitOfWork(client),
    events: new MongoEventRepository(db),
    seats: new MongoSeatRepository(db),
    ids: new UuidV7Generator(),
  };
}
