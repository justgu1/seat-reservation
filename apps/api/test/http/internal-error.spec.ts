import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApiApp } from '../../src/app';

describe('an unexpected failure', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApiApp({
      mongodbUri: 'mongodb://127.0.0.1:1/seat_reservation?serverSelectionTimeoutMS=1000',
      port: 0,
      holdTtlSeconds: 120,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers 500 INTERNAL_ERROR without leaking details', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const event = { name: 'x', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 1 };

    const res = await request(server).post('/events').send(event).expect(500);

    expect(res.body).toEqual({ code: 'INTERNAL_ERROR', message: 'Erro interno' });
  }, 30_000);
});
