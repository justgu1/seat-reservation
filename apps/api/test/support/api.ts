import type { INestApplication } from '@nestjs/common';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import request from 'supertest';
import { createApiApp } from '../../src/app';
import { migrate, mongoUri, startMongo } from './mongo';

export type Http = () => ReturnType<typeof request>;

export interface TestApi {
  mongo: StartedMongoDBContainer;
  app: INestApplication;
  http: Http;
  stop: () => Promise<void>;
}

/** The API over a real, migrated MongoDB: what a client observes, nothing mocked. */
export async function startApi(): Promise<TestApi> {
  const mongo = await startMongo();
  migrate(mongoUri(mongo));
  const app = await createApiApp({ mongodbUri: mongoUri(mongo), port: 0 });
  await app.init();
  const server = app.getHttpServer() as Parameters<typeof request>[0];
  return {
    mongo,
    app,
    http: () => request(server),
    stop: async () => {
      await app.close();
      await mongo.stop();
    },
  };
}
