import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { createMongoAdapters, createMongoClient } from '@seat/infra';
import { startFreezableProxy } from '../../api/test/support/freezable-proxy';
import { migrate, mongoUri, startMongo } from '../../api/test/support/mongo';

describe('reading the outbox backlog', () => {
  let mongo: StartedMongoDBContainer;
  beforeAll(async () => {
    mongo = await startMongo();
    migrate(mongoUri(mongo));
  }, 180_000);
  afterAll(async () => {
    await mongo.stop();
  });

  // The export of every metric of the worker waits for it.
  it('gives up soon when MongoDB stops answering', async () => {
    const proxy = await startFreezableProxy(mongo.getHost(), mongo.getMappedPort(27017));
    const client = createMongoClient(mongoUri(mongo, proxy.port));
    const { outbox } = createMongoAdapters(client);
    expect(await outbox.backlog()).toEqual({ count: 0, oldest: null });

    proxy.freeze();
    try {
      const asked = Date.now();
      await expect(outbox.backlog()).rejects.toThrow();
      expect(Date.now() - asked).toBeLessThan(5000);
    } finally {
      proxy.close();
      await client.close();
    }
    // Closing a client whose connections are frozen takes the driver a while.
  }, 60_000);
});
