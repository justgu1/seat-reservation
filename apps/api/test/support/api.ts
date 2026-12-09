import type { INestApplication } from '@nestjs/common';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { createMongoClient } from '@seat/infra';
import type { MongoClient } from 'mongodb';
import request from 'supertest';
import { createApiApp } from '../../src/app';
import { migrate, mongoUri, startMongo } from './mongo';

export type Http = () => ReturnType<typeof request>;

export interface TestApi {
  mongo: StartedMongoDBContainer;
  app: INestApplication;
  /** Direct access to the database, only to arrange states no endpoint creates yet. */
  client: MongoClient;
  http: Http;
  stop: () => Promise<void>;
}

/** The API over a real, migrated MongoDB: what a client observes, nothing mocked. */
export async function startApi(): Promise<TestApi> {
  const mongo = await startMongo();
  migrate(mongoUri(mongo));
  const client = createMongoClient(mongoUri(mongo));
  const app = await createApiApp({ mongodbUri: mongoUri(mongo), port: 0, holdTtlSeconds: 120 });
  await app.init();
  const server = app.getHttpServer() as Parameters<typeof request>[0];
  return {
    mongo,
    app,
    client,
    http: () => request(server),
    stop: async () => {
      await app.close();
      await client.close();
      await mongo.stop();
    },
  };
}
