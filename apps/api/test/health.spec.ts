import type { INestApplication } from '@nestjs/common';
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import request from 'supertest';
import { createApiApp } from '../src/app';

const MONGO_IMAGE = 'mongo:8.0.38';

describe('health', () => {
  let mongo: StartedMongoDBContainer;
  let app: INestApplication;
  const http = () => request(app.getHttpServer() as Parameters<typeof request>[0]);

  beforeAll(async () => {
    mongo = await new MongoDBContainer(MONGO_IMAGE).start();
    app = await createApiApp({
      mongodbUri: `${mongo.getConnectionString()}/seat_reservation?directConnection=true`,
      port: 0,
    });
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
});
