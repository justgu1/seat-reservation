import type { INestApplication } from '@nestjs/common';
import { UUID } from 'mongodb';
import request from 'supertest';
import { createApiApp } from '../../src/app';
import { startApi, type TestApi } from '../support/api';
import { mongoUri } from '../support/mongo';

interface ReservationBody {
  id: string;
  eventId: string;
  seatIds: string[];
  status: string;
  updatedAt: string;
}

describe('Idempotency Key on reservations', () => {
  let api: TestApi;
  const extra: INestApplication[] = [];
  const create = async () =>
    (
      await api
        .http()
        .post('/events')
        .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows: 2, seatsPerRow: 5 })
        .expect(201)
    ).body as { id: string };
  const reserve = (
    eventId: string,
    seatIds: string[],
    key: string,
    server: () => ReturnType<typeof request> = api.http,
  ) =>
    server().post(`/events/${eventId}/reservations`).set('Idempotency-Key', key).send({ seatIds });
  const expectError = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status,
      body: { code, message: expect.any(String) as string },
    });
  };
  const count = (collection: string, filter: object = {}) =>
    api.client.db().collection(collection).countDocuments(filter);

  beforeAll(async () => {
    api = await startApi();
  }, 180_000);
  afterAll(async () => {
    await Promise.all(extra.map((app) => app.close()));
    await api.stop();
  });

  it('answers a resend with 201 and the same reservation, creating nothing more', async () => {
    const event = await create();
    const key = crypto.randomUUID();
    const first = await reserve(event.id, ['A1', 'A2'], key).expect(201);

    const again = await reserve(event.id, ['A1', 'A2'], key);

    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(await count('reservations', { eventId: new UUID(event.id) })).toBe(1);
    expect(
      await count('outbox', { reservationId: new UUID((first.body as ReservationBody).id) }),
    ).toBe(1);
  });

  it('does not care about the order of the seatIds', async () => {
    const event = await create();
    const key = crypto.randomUUID();
    const first = await reserve(event.id, ['A1', 'B2', 'A3'], key).expect(201);

    const again = await reserve(event.id, ['A3', 'A1', 'B2'], key);

    expect(again.status).toBe(201);
    expect((again.body as ReservationBody).id).toBe((first.body as ReservationBody).id);
  });

  it('shows the current status of the reservation on a resend', async () => {
    const event = await create();
    const key = crypto.randomUUID();
    const first = (await reserve(event.id, ['A1'], key).expect(201)).body as ReservationBody;
    await api.client
      .db()
      .collection<{ _id: UUID }>('reservations')
      .updateOne(
        { _id: new UUID(first.id) },
        { $set: { status: 'CONFIRMED', updatedAt: new Date() } },
      );

    const again = await reserve(event.id, ['A1'], key);

    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ id: first.id, status: 'CONFIRMED' });
  });

  it('answers 422 IDEMPOTENCY_KEY_REUSED for another request with the same key', async () => {
    const event = await create();
    const other = await create();
    const key = crypto.randomUUID();
    await reserve(event.id, ['A1', 'A2'], key).expect(201);

    expectError(await reserve(event.id, ['A1', 'A3'], key), 422, 'IDEMPOTENCY_KEY_REUSED');
    expectError(await reserve(event.id, ['A1'], key), 422, 'IDEMPOTENCY_KEY_REUSED');
    expectError(await reserve(other.id, ['A1', 'A2'], key), 422, 'IDEMPOTENCY_KEY_REUSED');
    expect(await count('reservations', { eventId: new UUID(other.id) })).toBe(0);
  });

  it('checks the key before the event: a used key wins over 404', async () => {
    const event = await create();
    const key = crypto.randomUUID();
    await reserve(event.id, ['A1'], key).expect(201);

    const res = await reserve('01930000-0000-7000-8000-000000000000', ['A1'], key);

    expectError(res, 422, 'IDEMPOTENCY_KEY_REUSED');
  });

  describe('a refused request does not consume the key', () => {
    it('after 404 for an event that does not exist', async () => {
      const key = crypto.randomUUID();
      expectError(
        await reserve('01930000-0000-7000-8000-000000000000', ['A1'], key),
        404,
        'NOT_FOUND',
      );

      const event = await create();

      expect((await reserve(event.id, ['A1'], key)).status).toBe(201);
    });

    it('after 400 for a seat the event does not have', async () => {
      const event = await create();
      const key = crypto.randomUUID();
      expectError(await reserve(event.id, ['C1'], key), 400, 'VALIDATION_ERROR');

      expect((await reserve(event.id, ['A1'], key)).status).toBe(201);
    });

    it('after 400 for a malformed body', async () => {
      const event = await create();
      const key = crypto.randomUUID();
      expectError(await reserve(event.id, [], key), 400, 'VALIDATION_ERROR');

      expect((await reserve(event.id, ['A1'], key)).status).toBe(201);
    });

    it('after 409, leaving no key behind', async () => {
      const event = await create();
      await reserve(event.id, ['A1'], crypto.randomUUID()).expect(201);
      const key = crypto.randomUUID();
      expectError(await reserve(event.id, ['A1', 'A2'], key), 409, 'SEAT_UNAVAILABLE');

      expect(await count('idempotency_keys', { _id: key })).toBe(0);
      expect((await reserve(event.id, ['A2'], key)).status).toBe(201);
    });
  });

  it('records the key as the reservation transaction writes it', async () => {
    const event = await create();
    const key = crypto.randomUUID();
    const created = (await reserve(event.id, ['A1'], key).expect(201)).body as ReservationBody;

    const doc = await api.client
      .db()
      .collection<{ _id: string }>('idempotency_keys')
      .findOne({ _id: key });

    expect(doc).toMatchObject({
      _id: key,
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      reservationId: new UUID(created.id),
      createdAt: expect.any(Date) as Date,
    });
  });

  it('shares one key across replicas, in parallel: one reservation, never a 5xx', async () => {
    for (let i = 0; i < 2; i++) {
      const app = await createApiApp({
        mongodbUri: mongoUri(api.mongo),
        port: 0,
        holdTtlSeconds: 120,
      });
      await app.init();
      extra.push(app);
    }
    const servers = [api.app, ...extra].map(
      (app) => () => request(app.getHttpServer() as Parameters<typeof request>[0]),
    );
    const event = await create();
    const keys = Array.from({ length: 5 }, () => crypto.randomUUID());

    const results = await Promise.all(
      keys.flatMap((key, k) => {
        const seats = [`A${String(k + 1)}`, `B${String(k + 1)}`];
        return Array.from({ length: 12 }, (_, n) =>
          reserve(event.id, n % 2 ? seats : [...seats].reverse(), key, servers[n % 3]),
        );
      }),
    );

    for (const res of results) {
      if (res.status === 409) {
        expect(res.body).toEqual({
          code: 'IDEMPOTENCY_KEY_IN_PROGRESS',
          message: expect.any(String) as string,
        });
      } else {
        expect(res.status).toBe(201);
      }
    }
    // Each key made exactly one reservation, and every 201 of a key names that one.
    const ids = new Map<string, Set<string>>();
    results.forEach((res, n) => {
      if (res.status !== 201) return;
      const key = keys[Math.floor(n / 12)] as string;
      ids.set(key, (ids.get(key) ?? new Set()).add((res.body as ReservationBody).id));
    });
    for (const found of ids.values()) expect(found.size).toBe(1);
    // The first request of each key always wins, so every key is accounted for.
    expect(ids.size).toBe(keys.length);
    expect(await count('idempotency_keys', { _id: { $in: keys as never[] } })).toBe(keys.length);
    expect(await count('reservations', { eventId: new UUID(event.id) })).toBe(keys.length);
  }, 60_000);
});
