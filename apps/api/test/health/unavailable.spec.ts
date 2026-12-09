import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApiApp } from '../../src/app';

describe('health without MongoDB', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer() as Parameters<typeof request>[0]);

  beforeAll(async () => {
    app = await createApiApp({
      mongodbUri: 'mongodb://127.0.0.1:1/seat_reservation',
      port: 0,
      holdTtlSeconds: 120,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('keeps the process alive', async () => {
    await http().get('/health/live').expect(200, { status: 'ok' });
  });

  it('is not ready to receive traffic', async () => {
    await http().get('/health/ready').expect(503, { status: 'unavailable' });
  });
});
