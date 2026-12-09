import type { INestApplication } from '@nestjs/common';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import request from 'supertest';
import { createApiApp } from '../../src/app';
import { startFreezableProxy } from '../support/freezable-proxy';
import { mongoUri, startMongo } from '../support/mongo';

describe('health', () => {
  let mongo: StartedMongoDBContainer;
  let app: INestApplication;
  const http = () => request(app.getHttpServer() as Parameters<typeof request>[0]);

  beforeAll(async () => {
    mongo = await startMongo();
    app = await createApiApp({ mongodbUri: mongoUri(mongo), port: 0, holdTtlSeconds: 120 });
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app.close();
    await mongo.stop();
  });

  it('reports the process as alive', async () => {
    await http().get('/health/live').expect(200, { status: 'ok' });
  });

  it('reports ready while MongoDB answers', async () => {
    await http().get('/health/ready').expect(200, { status: 'ok' });
  });

  it('stops being ready when an open connection to MongoDB stops answering', async () => {
    const proxy = await startFreezableProxy(mongo.getHost(), mongo.getMappedPort(27017));
    const partitioned = await createApiApp({
      mongodbUri: mongoUri(mongo, proxy.port),
      port: 0,
      holdTtlSeconds: 120,
    });
    await partitioned.init();
    const server = partitioned.getHttpServer() as Parameters<typeof request>[0];
    await request(server).get('/health/ready').expect(200);

    proxy.freeze();

    await request(server).get('/health/ready').timeout(5000).expect(503);
    proxy.close();
    await partitioned.close();
  }, 30_000);
});
