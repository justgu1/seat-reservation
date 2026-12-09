import { UUID } from 'mongodb';
import type { Test } from 'supertest';
import { startApi, type TestApi } from '../support/api';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const valid = { name: 'Rock in Rio', startsAt: '2027-09-01T20:00:00Z', rows: 3, seatsPerRow: 4 };

async function expectError(pending: Test, status: number, code: string): Promise<void> {
  const { status: actual, body } = (await pending) as { status: number; body: unknown };
  expect({ status: actual, body }).toEqual({
    status,
    body: { code, message: expect.any(String) as string },
  });
}

describe('events', () => {
  let api: TestApi;
  const create = async (overrides: object = {}) =>
    (
      await api
        .http()
        .post('/events')
        .send({ ...valid, ...overrides })
        .expect(201)
    ).body as {
      id: string;
    };

  beforeAll(async () => {
    api = await startApi();
  }, 180_000);
  afterAll(async () => {
    await api.stop();
  });

  describe('creating an event', () => {
    it('answers 201 with the event, its counters and an ETag', async () => {
      const res = await api.http().post('/events').send(valid).expect(201);

      expect(res.headers.etag).toBe('"1"');
      expect(res.body).toEqual({
        id: expect.stringMatching(UUID_V7) as string,
        name: 'Rock in Rio',
        startsAt: '2027-09-01T20:00:00.000Z',
        version: 1,
        seats: { total: 12, available: 12, held: 0, sold: 0 },
      });
    });

    it('accepts the largest event, 26 rows of 100 seats', async () => {
      const { id } = await create({ rows: 26, seatsPerRow: 100 });

      const seats = (await api.http().get(`/events/${id}/seats`).expect(200)).body as unknown[];

      expect(seats).toHaveLength(2600);
    });

    it('accepts a name of exactly 200 characters', async () => {
      await create({ name: 'x'.repeat(200) });
    });

    it.each([
      ['a missing field', { name: 'x', startsAt: valid.startsAt, rows: 1 }],
      ['an empty name', { ...valid, name: '' }],
      ['a name over 200 characters', { ...valid, name: 'x'.repeat(201) }],
      ['a date that does not exist', { ...valid, startsAt: '2027-02-31T10:00:00Z' }],
      ['a date that is not a date-time', { ...valid, startsAt: '2027-09-01' }],
      ['zero rows', { ...valid, rows: 0 }],
      ['27 rows', { ...valid, rows: 27 }],
      ['zero seats per row', { ...valid, seatsPerRow: 0 }],
      ['101 seats per row', { ...valid, seatsPerRow: 101 }],
      ['rows as a string', { ...valid, rows: '3' }],
      ['a fractional number of rows', { ...valid, rows: 1.5 }],
      ['an unknown field', { ...valid, venue: 'Maracanã' }],
      ['a body that is not an object', [valid]],
    ])('answers 400 VALIDATION_ERROR for %s', async (_case, body) => {
      await expectError(api.http().post('/events').send(body), 400, 'VALIDATION_ERROR');
    });
  });

  describe('reading an event', () => {
    it('answers the created event, counted from its seats, with the same ETag', async () => {
      const { id } = await create();

      const res = await api.http().get(`/events/${id}`).expect(200);

      expect(res.headers.etag).toBe('"1"');
      expect(res.body).toEqual({
        id,
        name: 'Rock in Rio',
        startsAt: '2027-09-01T20:00:00.000Z',
        version: 1,
        seats: { total: 12, available: 12, held: 0, sold: 0 },
      });
    });

    it('counts held and sold seats apart from the available ones', async () => {
      const { id } = await create({ rows: 1, seatsPerRow: 5 });
      const seats = api.client.db().collection('seats');
      const eventId = new UUID(id);
      await seats.updateMany(
        { eventId, seatId: { $in: ['A1', 'A2'] } },
        { $set: { status: 'HELD' } },
      );
      await seats.updateMany({ eventId, seatId: 'A3' }, { $set: { status: 'SOLD' } });

      const event = (await api.http().get(`/events/${id}`)).body as { seats: unknown };
      const map = (await api.http().get(`/events/${id}/seats`)).body as { status: string }[];

      expect(event.seats).toEqual({ total: 5, available: 2, held: 2, sold: 1 });
      expect(map.map((seat) => seat.status)).toEqual([
        'HELD',
        'HELD',
        'SOLD',
        'AVAILABLE',
        'AVAILABLE',
      ]);
    });

    it('keeps events apart', async () => {
      const first = await create({ rows: 1, seatsPerRow: 2 });
      const second = await create({ rows: 1, seatsPerRow: 5 });

      const seats = (await api.http().get(`/events/${first.id}/seats`)).body as unknown[];
      const event = (await api.http().get(`/events/${second.id}`)).body as {
        seats: { total: number };
      };

      expect(first.id).not.toBe(second.id);
      expect(seats).toHaveLength(2);
      expect(event.seats.total).toBe(5);
    });
  });

  describe('the seat map', () => {
    it('lists every seat AVAILABLE and unowned, in natural order', async () => {
      const { id } = await create({ rows: 2, seatsPerRow: 11 });

      const res = await api.http().get(`/events/${id}/seats`).expect(200);

      const body = res.body as { id: string }[];
      const row = (letter: string) =>
        Array.from({ length: 11 }, (_, i) => `${letter}${String(i + 1)}`);
      expect(body.map((seat) => seat.id)).toEqual([...row('A'), ...row('B')]);
      expect(body[9]).toEqual({ id: 'A10', status: 'AVAILABLE', reservationId: null });
    });
  });

  describe('an event that does not exist', () => {
    it.each(['/events/019b0000-0000-7000-8000-000000000000', '/events/abc', '/events/123'])(
      'answers 404 NOT_FOUND for %s, and for its seats',
      async (path) => {
        await expectError(api.http().get(path), 404, 'NOT_FOUND');
        await expectError(api.http().get(`${path}/seats`), 404, 'NOT_FOUND');
      },
    );
  });

  describe('errors in general', () => {
    it('answers malformed JSON as 400 VALIDATION_ERROR', async () => {
      const malformed = api.http().post('/events').set('Content-Type', 'application/json');

      await expectError(malformed.send('{oops'), 400, 'VALIDATION_ERROR');
    });

    it('answers an unknown route as 404 NOT_FOUND', async () => {
      await expectError(api.http().get('/nowhere'), 404, 'NOT_FOUND');
    });
  });
});
