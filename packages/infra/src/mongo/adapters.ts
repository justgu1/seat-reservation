import type {
  Clock,
  EventRepository,
  IdGenerator,
  OutboxRepository,
  ReservationRepository,
  SeatRepository,
  UnitOfWork,
} from '@seat/core';
import type { MongoClient } from 'mongodb';
import { MongoEventRepository } from './events/event-repository';
import { UuidV7Generator } from './ids';
import { MongoSeatRepository } from './events/seat-repository';
import { SystemClock } from './clock';
import { MongoOutboxRepository } from './reservations/outbox-repository';
import { MongoReservationRepository } from './reservations/reservation-repository';
import { MongoUnitOfWork } from './unit-of-work';

export interface MongoAdapters {
  unitOfWork: UnitOfWork;
  events: EventRepository;
  seats: SeatRepository;
  reservations: ReservationRepository;
  outbox: OutboxRepository;
  ids: IdGenerator;
  clock: Clock;
}

export function createMongoAdapters(client: MongoClient): MongoAdapters {
  const db = client.db();
  return {
    unitOfWork: new MongoUnitOfWork(client),
    events: new MongoEventRepository(db),
    seats: new MongoSeatRepository(db),
    reservations: new MongoReservationRepository(db),
    outbox: new MongoOutboxRepository(db),
    ids: new UuidV7Generator(),
    clock: new SystemClock(),
  };
}
