import type {
  Clock,
  EventRepository,
  IdGenerator,
  IdempotencyKeyRepository,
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
import { MongoIdempotencyKeyRepository } from './reservations/idempotency-key-repository';
import { type GatewayCharges, MongoGatewayCharges } from './payments/gateway-charges';
import { MongoOutboxRepository, type OutboxBacklog } from './reservations/outbox-repository';
import { MongoReservationRepository } from './reservations/reservation-repository';
import { MongoUnitOfWork } from './unit-of-work';

export interface MongoAdapters {
  unitOfWork: UnitOfWork;
  events: EventRepository;
  seats: SeatRepository;
  reservations: ReservationRepository;
  idempotencyKeys: IdempotencyKeyRepository;
  outbox: OutboxRepository & OutboxBacklog;
  ids: IdGenerator;
  clock: Clock;
  gatewayCharges: GatewayCharges;
}

export function createMongoAdapters(client: MongoClient): MongoAdapters {
  const db = client.db();
  return {
    unitOfWork: new MongoUnitOfWork(client),
    events: new MongoEventRepository(db),
    seats: new MongoSeatRepository(db),
    reservations: new MongoReservationRepository(db),
    idempotencyKeys: new MongoIdempotencyKeyRepository(db),
    outbox: new MongoOutboxRepository(db),
    ids: new UuidV7Generator(),
    clock: new SystemClock(),
    gatewayCharges: new MongoGatewayCharges(db),
  };
}
