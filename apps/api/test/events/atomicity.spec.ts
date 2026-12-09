import { type Event } from '@seat/core';
import { createMongoAdapters, createMongoClient, type MongoAdapters } from '@seat/infra';
import type { MongoClient } from 'mongodb';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { migrate, mongoUri, startMongo } from '../support/mongo';

describe('the event and its seats are written together or not at all', () => {
  let mongo: StartedMongoDBContainer;
  let client: MongoClient;
  let adapters: MongoAdapters;
  const event: Event = {
    id: '019b0000-0000-7000-8000-000000000001',
    name: 'Show',
    startsAt: new Date('2027-01-01T00:00:00Z'),
    rows: 1,
    seatsPerRow: 1,
    version: 1,
  };
  const seat = (seatId: string) => ({
    eventId: event.id,
    seatId,
    row: 'A',
    number: 1,
    status: 'AVAILABLE' as const,
    reservationId: null,
  });

  beforeAll(async () => {
    mongo = await startMongo();
    migrate(mongoUri(mongo));
    client = createMongoClient(mongoUri(mongo));
    adapters = createMongoAdapters(client);
  }, 180_000);
  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });

  it('leaves no event behind when its seats cannot be written', async () => {
    const duplicatedSeats = [seat('A1'), seat('A1')];

    await expect(
      adapters.unitOfWork.run(async () => {
        await adapters.events.insert(event);
        await adapters.seats.insertMany(duplicatedSeats);
      }),
    ).rejects.toThrow();

    await expect(adapters.events.findById(event.id)).resolves.toBeNull();
  });

  it('refuses a write made outside a unit of work', async () => {
    await expect(adapters.events.insert(event)).rejects.toThrow('UnitOfWork.run');
    await expect(adapters.events.findById(event.id)).resolves.toBeNull();
  });
});
