import type { INestApplication } from '@nestjs/common';
import { UUID } from 'mongodb';
import request from 'supertest';
import { createApiApp } from '../../src/app';
import { startApi, type TestApi } from '../support/api';
import { mongoUri } from '../support/mongo';

interface EventBody {
  id: string;
  version: number;
  seats: { total: number; available: number; held: number; sold: number };
}
interface ReservationBody {
  id: string;
  eventId: string;
  seatIds: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
}
interface SeatBody {
  id: string;
  status: string;
  reservationId: string | null;
}

const TRACEPARENT = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';

describe('reserving seats, all or nothing', () => {
  let api: TestApi;
  const create = async (rows = 2, seatsPerRow = 5) =>
    (
      await api
        .http()
        .post('/events')
        .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows, seatsPerRow })
        .expect(201)
    ).body as EventBody;
  const reserve = (
    eventId: string,
    seatIds: unknown,
    key: string | null = crypto.randomUUID(),
    server: () => request.Test | ReturnType<typeof request> = api.http,
  ) => {
    const pending = (server() as ReturnType<typeof request>).post(
      `/events/${eventId}/reservations`,
    );
    return (key === null ? pending : pending.set('Idempotency-Key', key)).send(
      seatIds === undefined ? {} : { seatIds },
    );
  };
  const seatsOf = async (eventId: string) =>
    (await api.http().get(`/events/${eventId}/seats`).expect(200)).body as SeatBody[];
  const eventOf = async (eventId: string) =>
    (await api.http().get(`/events/${eventId}`).expect(200)).body as EventBody;
  const expectError = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status,
      body: { code, message: expect.any(String) as string },
    });
  };

  beforeAll(async () => {
    api = await startApi();
  }, 180_000);
  afterAll(async () => {
    await api.stop();
  });

  it('answers 201 with a PENDING reservation and holds its seats for it', async () => {
    const event = await create();

    const res = await reserve(event.id, ['A1', 'B2']);

    expect(res.status).toBe(201);
    const reservation = res.body as ReservationBody;
    expect(reservation).toEqual({
      id: expect.any(String) as string,
      eventId: event.id,
      seatIds: ['A1', 'B2'],
      status: 'PENDING',
      createdAt: expect.any(String) as string,
      updatedAt: reservation.createdAt,
    });
    const held = (await seatsOf(event.id)).filter((seat) => seat.status === 'HELD');
    expect(held).toEqual([
      { id: 'A1', status: 'HELD', reservationId: reservation.id },
      { id: 'B2', status: 'HELD', reservationId: reservation.id },
    ]);
  });

  it('reads the reservation back by id', async () => {
    const event = await create();
    const created = (await reserve(event.id, ['A1'])).body as ReservationBody;

    const res = await api.http().get(`/reservations/${created.id}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(created);
  });

  it('answers 404 for a reservation that does not exist, whatever the id', async () => {
    expectError(
      await api.http().get('/reservations/01930000-0000-7000-8000-000000000000'),
      404,
      'NOT_FOUND',
    );
    expectError(await api.http().get('/reservations/not-an-id'), 404, 'NOT_FOUND');
  });

  it('keeps the counters in line with the map and never touches the version', async () => {
    const event = await create();
    await reserve(event.id, ['A1', 'A2', 'A3']).expect(201);
    await reserve(event.id, ['B1']).expect(201);

    const current = await eventOf(event.id);

    expect(current.version).toBe(event.version);
    expect(current.seats).toEqual({ total: 10, available: 6, held: 4, sold: 0 });
    const map = await seatsOf(event.id);
    expect(map.filter((seat) => seat.status === 'HELD')).toHaveLength(current.seats.held);
  });

  it('answers 409 SEAT_UNAVAILABLE naming the seat, and holds none of the others', async () => {
    const event = await create();
    await reserve(event.id, ['A2']).expect(201);

    const res = await reserve(event.id, ['A1', 'A2', 'A3']);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'SEAT_UNAVAILABLE', message: 'Assento A2 indisponível' });
    const free = (await seatsOf(event.id)).filter((seat) => seat.status === 'AVAILABLE');
    expect(free.map((seat) => seat.id)).toEqual(expect.arrayContaining(['A1', 'A3']));
    expect((await eventOf(event.id)).seats.held).toBe(1);
  });

  it('lets a refused request be repeated with the same key once the seats are fixed', async () => {
    const event = await create();
    await reserve(event.id, ['A1']).expect(201);
    const key = crypto.randomUUID();

    await reserve(event.id, ['A1', 'A2'], key).expect(409);

    expect((await reserve(event.id, ['A2'], key)).status).toBe(201);
  });

  it('writes the reservation and its ReservationCreated message together, with expiresAt', async () => {
    const event = await create();
    const before = Date.now();

    const res = await reserve(event.id, ['A1']).set('traceparent', TRACEPARENT);

    const created = res.body as ReservationBody;
    const id = new UUID(created.id);
    const db = api.client.db();
    const doc = await db
      .collection<{ _id: UUID; eventId: UUID; createdAt: Date; expiresAt: Date }>('reservations')
      .findOne({ _id: id });
    const outbox = await db
      .collection<{ reservationId: UUID }>('outbox')
      .find({ reservationId: id })
      .toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      type: 'ReservationCreated',
      reservationId: id,
      eventId: doc?.eventId,
      traceparent: TRACEPARENT,
      publishedAt: null,
    });
    expect(doc?.expiresAt.getTime()).toBe((doc?.createdAt.getTime() ?? 0) + 120_000);
    expect(doc?.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(doc).toMatchObject({ status: 'PENDING', cancellationReason: null });
  });

  describe('answers 400, holding nothing', () => {
    it.each([
      ['an empty list', []],
      ['more than 6 seats', ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2']],
      ['a repeated seat', ['A1', 'A1']],
      ['a malformed seat', ['a1']],
      ['a seat that is not a string', [1]],
      ['seatIds that is not a list', 'A1'],
      ['a seat beyond the last row', ['C1']],
      ['a seat beyond the last number', ['A6']],
      ['seat number 0', ['A0']],
      ['no seatIds', undefined],
    ])('for %s', async (_case, seatIds) => {
      const event = await create();

      expectError(await reserve(event.id, seatIds), 400, 'VALIDATION_ERROR');

      expect((await eventOf(event.id)).seats.held).toBe(0);
    });

    it('for an unknown field in the body', async () => {
      const event = await create();

      const res = await api
        .http()
        .post(`/events/${event.id}/reservations`)
        .set('Idempotency-Key', 'k')
        .send({ seatIds: ['A1'], extra: true });

      expectError(res, 400, 'VALIDATION_ERROR');
    });

    it('without the Idempotency-Key, or with one over 64 characters, or an empty one', async () => {
      const event = await create();

      expectError(await reserve(event.id, ['A1'], null), 400, 'VALIDATION_ERROR');
      expectError(await reserve(event.id, ['A1'], 'k'.repeat(65)), 400, 'VALIDATION_ERROR');
      expectError(await reserve(event.id, ['A1'], ''), 400, 'VALIDATION_ERROR');
      expect((await reserve(event.id, ['A1'], 'k'.repeat(64))).status).toBe(201);
    });

    it('checks the format before the event exists: 400 wins over 404', async () => {
      const missing = '01930000-0000-7000-8000-000000000000';

      expectError(await reserve(missing, []), 400, 'VALIDATION_ERROR');
      expectError(await reserve(missing, ['A1'], null), 400, 'VALIDATION_ERROR');
    });
  });

  it('answers 404 for an event that does not exist, whatever the id', async () => {
    expectError(await reserve('01930000-0000-7000-8000-000000000000', ['A1']), 404, 'NOT_FOUND');
    expectError(await reserve('not-an-id', ['A1']), 404, 'NOT_FOUND');
  });

  it('lets requests for different seats of the same event all succeed', async () => {
    const event = await create(2, 5);

    const results = await Promise.all(
      ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5'].map((seat) =>
        reserve(event.id, [seat]),
      ),
    );

    expect(results.map((res) => res.status)).toEqual(Array<number>(10).fill(201));
    expect((await eventOf(event.id)).seats).toEqual({ total: 10, available: 0, held: 10, sold: 0 });
  });

  describe('across replicas', () => {
    const extra: INestApplication[] = [];
    afterAll(async () => {
      await Promise.all(extra.map((app) => app.close()));
    });

    it('never gives a seat to two reservations, and never answers 5xx', async () => {
      const uri = mongoUri(api.mongo);
      for (let i = 0; i < 2; i++) {
        const app = await createApiApp({ mongodbUri: uri, port: 0, holdTtlSeconds: 120 });
        await app.init();
        extra.push(app);
      }
      const servers = [api.app, ...extra].map(
        (app) => () => request(app.getHttpServer() as Parameters<typeof request>[0]),
      );
      const event = await create(1, 12);
      // Overlapping groups of 3 seats on a 12-seat row: only some can win.
      const groups = Array.from({ length: 30 }, (_, n) => {
        const start = n % 10;
        return [`A${String(start + 1)}`, `A${String(start + 2)}`, `A${String(start + 3)}`];
      });

      const results = await Promise.all(
        groups.map((seatIds, n) => reserve(event.id, seatIds, undefined, servers[n % 3])),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.every((status) => status === 201 || status === 409)).toBe(true);
      const won = results
        .filter((res) => res.status === 201)
        .map((res) => res.body as ReservationBody);
      const claimed = won.flatMap((reservation) => reservation.seatIds);
      expect(new Set(claimed).size).toBe(claimed.length);
      const map = await seatsOf(event.id);
      for (const reservation of won) {
        for (const seatId of reservation.seatIds) {
          expect(map.find((seat) => seat.id === seatId)).toEqual({
            id: seatId,
            status: 'HELD',
            reservationId: reservation.id,
          });
        }
      }
      expect(map.filter((seat) => seat.status === 'HELD')).toHaveLength(claimed.length);
      expect((await eventOf(event.id)).seats.held).toBe(claimed.length);
    }, 60_000);
  });
});
