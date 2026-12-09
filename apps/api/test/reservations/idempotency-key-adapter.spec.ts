import { DomainError, IdempotencyKeyTaken } from '@seat/core';
import { createMongoAdapters, createMongoClient, type MongoAdapters } from '@seat/infra';
import type { MongoClient } from 'mongodb';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { migrate, mongoUri, startMongo } from '../support/mongo';

const RESERVATION = '019b0000-0000-7000-8000-000000000009';

const entry = (key: string, reservationId: string) => ({
  key,
  fingerprint: 'f'.repeat(64),
  reservationId,
  createdAt: new Date(),
});

describe('the Idempotency Key store, under MongoDB transactions', () => {
  let mongo: StartedMongoDBContainer;
  let client: MongoClient;
  let adapters: MongoAdapters;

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

  it('refuses a write outside the unit of work', async () => {
    await expect(adapters.idempotencyKeys.insert(entry('outside', RESERVATION))).rejects.toThrow(
      /UnitOfWork/,
    );
  });

  it('stores the key and finds it back, once committed', async () => {
    const stored = entry('stored', '019b0000-0000-7000-8000-000000000001');

    await adapters.unitOfWork.run(() => adapters.idempotencyKeys.insert(stored));

    expect(await adapters.idempotencyKeys.find('stored')).toEqual(stored);
    expect(await adapters.idempotencyKeys.find('never-stored')).toBeNull();
  });

  it('tells a key that is already committed from one still being written', async () => {
    const first = entry('race', '019b0000-0000-7000-8000-000000000002');
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let inserted!: () => void;
    const firstInserted = new Promise<void>((resolve) => (inserted = resolve));

    // The first transaction has written the key but not committed yet.
    const winner = adapters.unitOfWork.run(async () => {
      await adapters.idempotencyKeys.insert(first);
      inserted();
      await hold;
    });
    await firstInserted;

    const concurrent = adapters.unitOfWork.run(() =>
      adapters.idempotencyKeys.insert(entry('race', '019b0000-0000-7000-8000-000000000003')),
    );
    await expect(concurrent).rejects.toMatchObject({
      constructor: DomainError,
      code: 'IDEMPOTENCY_KEY_IN_PROGRESS',
    });

    release();
    await winner;

    const later = adapters.unitOfWork.run(() =>
      adapters.idempotencyKeys.insert(entry('race', '019b0000-0000-7000-8000-000000000004')),
    );
    await expect(later).rejects.toBeInstanceOf(IdempotencyKeyTaken);
    expect((await adapters.idempotencyKeys.find('race'))?.reservationId).toBe(first.reservationId);
  });

  it('leaves a rolled-back key free', async () => {
    await expect(
      adapters.unitOfWork.run(async () => {
        await adapters.idempotencyKeys.insert(entry('rolled-back', RESERVATION));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await adapters.idempotencyKeys.find('rolled-back')).toBeNull();
  });

  it('expires keys by a TTL index on createdAt, 24 h by default', async () => {
    const indexes = await client.db().collection('idempotency_keys').indexes();

    expect(indexes).toContainEqual(
      expect.objectContaining({ key: { createdAt: 1 }, expireAfterSeconds: 86_400 }),
    );
  });
});
