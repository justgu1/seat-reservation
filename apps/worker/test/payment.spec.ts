import { connect } from 'amqplib';
import { PAYMENT_QUEUE } from '@seat/infra';
import { eventually, startStack, type Stack } from './support/stack';

interface ReservationBody {
  id: string;
  status: string;
  updatedAt: string;
}
interface SeatBody {
  id: string;
  status: string;
  reservationId: string | null;
}

describe('payment of a reservation', () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await startStack();
  });
  afterAll(async () => {
    await stack.stop();
  });

  const createEvent = async (seatsPerRow = 6) =>
    (
      (
        await stack
          .http()
          .post('/events')
          .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow })
          .expect(201)
      ).body as { id: string }
    ).id;
  const reserve = async (eventId: string, seatIds: string[]) =>
    (
      await stack
        .http()
        .post(`/events/${eventId}/reservations`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ seatIds })
        .expect(201)
    ).body as ReservationBody;
  const reservationOf = async (id: string) =>
    (await stack.http().get(`/reservations/${id}`).expect(200)).body as ReservationBody;
  const seatsOf = async (eventId: string) =>
    (await stack.http().get(`/events/${eventId}/seats`).expect(200)).body as SeatBody[];
  const settled = (id: string) =>
    eventually(
      () => reservationOf(id),
      (r) => r.status !== 'PENDING',
    );
  const statusesOf = async (eventId: string, seatIds: string[]) =>
    (await seatsOf(eventId)).filter((s) => seatIds.includes(s.id)).map((s) => s.status);
  /** The test is the "another publisher": it puts a message on the queue as the relay would. */
  const publishRaw = async (body: string, times = 1) => {
    const connection = await connect(stack.rabbit.getAmqpUrl());
    const channel = await connection.createConfirmChannel();
    for (let i = 0; i < times; i++)
      channel.sendToQueue(PAYMENT_QUEUE, Buffer.from(body), { persistent: true });
    await channel.waitForConfirms();
    await connection.close();
  };

  it('confirms an approved reservation and sells its seats', async () => {
    const worker = await stack.startWorker();
    const eventId = await createEvent();
    const reservation = await reserve(eventId, ['A1', 'A2']);
    expect(reservation.status).toBe('PENDING');

    expect((await settled(reservation.id)).status).toBe('CONFIRMED');
    expect(await statusesOf(eventId, ['A1', 'A2'])).toEqual(['SOLD', 'SOLD']);
    await worker.stop();
  });

  it('cancels a declined reservation and frees its seats', async () => {
    const worker = await stack.startWorker({
      payment: {
        minLatencyMs: 0,
        maxLatencyMs: 20,
        declineRate: 1,
        transientErrorRate: 0,
        retryDelaysMs: [100],
        prefetch: 10,
      },
    });
    const eventId = await createEvent();
    const reservation = await reserve(eventId, ['A1', 'A2']);

    expect((await settled(reservation.id)).status).toBe('CANCELLED');
    const seats = await eventually(
      () => seatsOf(eventId),
      (all) => all.every((s) => s.status === 'AVAILABLE'),
    );
    expect(seats.map((s) => s.reservationId)).toEqual(Array<null>(6).fill(null));
    await worker.stop();
  });

  it('gives the seats of a declined reservation to the next buyer', async () => {
    const worker = await stack.startWorker({
      payment: {
        minLatencyMs: 0,
        maxLatencyMs: 20,
        declineRate: 1,
        transientErrorRate: 0,
        retryDelaysMs: [100],
        prefetch: 10,
      },
    });
    const eventId = await createEvent();
    const first = await reserve(eventId, ['A1']);
    await settled(first.id);

    await reserve(eventId, ['A1']);
    await worker.stop();
  });

  it('reports ready only while MongoDB and RabbitMQ are both reachable', async () => {
    const worker = await stack.startWorker();
    expect(await worker.ready()).toBe(true);

    stack.broker.down();
    await eventually(
      () => worker.ready(),
      (ready) => !ready,
    );
    expect(await worker.ready()).toBe(false);

    stack.broker.up();
    expect(await eventually(() => worker.ready(), Boolean)).toBe(true);
    await worker.stop();
  });

  it('keeps accepting reservations with RabbitMQ down and pays them when it returns', async () => {
    const worker = await stack.startWorker();
    const eventId = await createEvent();
    stack.broker.down();

    const reservation = await reserve(eventId, ['A1']);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect((await reservationOf(reservation.id)).status).toBe('PENDING');

    stack.broker.up();
    expect((await settled(reservation.id)).status).toBe('CONFIRMED');
    await worker.stop();
  });

  it('drops a malformed message and keeps paying', async () => {
    const worker = await stack.startWorker();
    await publishRaw('not json');
    const eventId = await createEvent();
    const reservation = await reserve(eventId, ['A1']);

    expect((await settled(reservation.id)).status).toBe('CONFIRMED');
    await worker.stop();
  });

  it('settles a reservation once, however many times its message is delivered', async () => {
    const eventId = await createEvent();
    const reservation = await reserve(eventId, ['A1', 'A2']);
    const body = JSON.stringify({ reservationId: reservation.id, eventId });
    await publishRaw(body, 8);
    const workers = await Promise.all([
      stack.startWorker({
        payment: {
          minLatencyMs: 0,
          maxLatencyMs: 50,
          declineRate: 0.5,
          transientErrorRate: 0,
          retryDelaysMs: [100],
          prefetch: 10,
        },
      }),
      stack.startWorker({
        payment: {
          minLatencyMs: 0,
          maxLatencyMs: 50,
          declineRate: 0.5,
          transientErrorRate: 0,
          retryDelaysMs: [100],
          prefetch: 10,
        },
      }),
    ]);

    const result = await settled(reservation.id);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const later = await reservationOf(reservation.id);
    expect(later).toEqual(result);
    expect(await statusesOf(eventId, ['A1', 'A2'])).toEqual(
      result.status === 'CONFIRMED' ? ['SOLD', 'SOLD'] : ['AVAILABLE', 'AVAILABLE'],
    );
    await Promise.all(workers.map((w) => w.stop()));
  });
});
