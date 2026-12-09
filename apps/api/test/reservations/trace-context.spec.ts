import { UUID } from 'mongodb';
import { startApi, type TestApi } from '../support/api';

const TRACE = '0af7651916cd43dd8448eb211c80319c';
const SPAN = 'b7ad6b7169203331';

describe('the trace context a reservation keeps', () => {
  let api: TestApi;
  const stored = async (traceparent: string) => {
    const event = (
      await api
        .http()
        .post('/events')
        .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 1 })
        .expect(201)
    ).body as { id: string };
    const res = await api
      .http()
      .post(`/events/${event.id}/reservations`)
      .set('Idempotency-Key', crypto.randomUUID())
      .set('traceparent', traceparent)
      .send({ seatIds: ['A1'] })
      .expect(201);
    const doc = await api.client
      .db()
      .collection<{ _id: UUID; traceparent: string | null }>('reservations')
      .findOne({ _id: new UUID((res.body as { id: string }).id) });
    return doc?.traceparent;
  };

  beforeAll(async () => {
    api = await startApi();
  }, 180_000);
  afterAll(async () => {
    await api.stop();
  });

  it.each([
    ['a future version with extra fields', `01-${TRACE}-${SPAN}-01-extra`],
    ['a future version with exactly four fields', `01-${TRACE}-${SPAN}-01`],
  ])('keeps %s', async (_case, traceparent) => {
    expect(await stored(traceparent)).toBe(traceparent);
  });

  it.each([
    ['version 00 with extra fields', `00-${TRACE}-${SPAN}-01-extra`],
    ['uppercase hex', `00-${TRACE.toUpperCase()}-${SPAN.toUpperCase()}-01`],
    ['the forbidden version ff', `ff-${TRACE}-${SPAN}-01`],
    ['an all-zero trace id', `00-${'0'.repeat(32)}-${SPAN}-01`],
    ['an all-zero span id', `00-${TRACE}-${'0'.repeat(16)}-01`],
    ['garbage', 'not-a-traceparent'],
  ])('drops %s, and still reserves', async (_case, traceparent) => {
    expect(await stored(traceparent)).toBeNull();
  });
});
