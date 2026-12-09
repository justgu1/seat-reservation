import { createMongoAdapters, createMongoClient } from '@seat/infra';
import type { ReservationCreated } from '@seat/core';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { MongoClient } from 'mongodb';
import { migrate, mongoUri, startMongo } from '../../api/test/support/mongo';

describe('the outbox lease', () => {
  let mongo: StartedMongoDBContainer;
  let client: MongoClient;
  let adapters: ReturnType<typeof createMongoAdapters>;
  const T0 = new Date('2027-01-01T00:00:00Z');
  const after = (ms: number) => new Date(T0.getTime() + ms);

  beforeAll(async () => {
    mongo = await startMongo();
    migrate(mongoUri(mongo));
    client = createMongoClient(mongoUri(mongo));
    adapters = createMongoAdapters(client);
  });
  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });
  beforeEach(async () => {
    await client.db().collection('outbox').deleteMany({});
  });

  const add = async (createdAt = T0): Promise<ReservationCreated> => {
    const message: ReservationCreated = {
      id: adapters.ids.next(),
      type: 'ReservationCreated',
      reservationId: adapters.ids.next(),
      eventId: adapters.ids.next(),
      traceparent: null,
      createdAt,
    };
    await adapters.unitOfWork.run(() => adapters.outbox.add(message));
    return message;
  };

  it('hands one message to only one of two relays claiming at once', async () => {
    const message = await add();

    const claims = await Promise.all([
      adapters.outbox.claimNext(T0, 10_000),
      adapters.outbox.claimNext(T0, 10_000),
    ]);

    expect(claims.filter(Boolean)).toEqual([message]);
  });

  it('does not hand a leased message to anyone until the lease ends', async () => {
    const message = await add();
    await adapters.outbox.claimNext(T0, 10_000);

    expect(await adapters.outbox.claimNext(after(9_999), 10_000)).toBeNull();
    expect(await adapters.outbox.claimNext(after(10_000), 10_000)).toEqual(message);
  });

  it('hands the oldest message first', async () => {
    const newer = await add(after(1000));
    const older = await add(T0);

    expect(await adapters.outbox.claimNext(T0, 10_000)).toEqual(older);
    expect(await adapters.outbox.claimNext(T0, 10_000)).toEqual(newer);
  });

  it('hands a released message again at once', async () => {
    const message = await add();
    await adapters.outbox.claimNext(T0, 10_000);
    await adapters.outbox.release(message.id);

    expect(await adapters.outbox.claimNext(T0, 10_000)).toEqual(message);
  });

  it('never hands a published message again', async () => {
    const message = await add();
    await adapters.outbox.claimNext(T0, 10_000);
    await adapters.outbox.markPublished(message.id, T0);

    expect(await adapters.outbox.claimNext(after(60_000), 10_000)).toBeNull();
  });
});
