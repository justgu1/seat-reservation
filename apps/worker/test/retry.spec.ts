import { type PaymentGateway, type PaymentOutcome, TransientPaymentError } from '@seat/core';
import { createMongoClient, PAYMENT_DLQ, PAYMENT_QUEUE } from '@seat/infra';
import { connect } from 'amqplib';
import { mongoUri } from '../../api/test/support/mongo';
import { eventually, startStack, type Stack } from './support/stack';

interface ReservationBody {
  id: string;
  status: string;
}
interface SeatBody {
  id: string;
  status: string;
}

/** A gateway that fails with the given errors, one per call, and approves afterwards. */
function failing(...errors: Error[]): PaymentGateway & { calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    charge: (): Promise<PaymentOutcome> => {
      const error = errors[calls++];
      return error ? Promise.reject(error) : Promise.resolve('APPROVED');
    },
  };
}

describe('retry and dead-letter of the payment', () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await startStack();
  });
  afterAll(async () => {
    await stack.stop();
  });

  const reserve = async () => {
    const event = await stack
      .http()
      .post('/events')
      .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 4 })
      .expect(201);
    const eventId = (event.body as { id: string }).id;
    const reservation = await stack
      .http()
      .post(`/events/${eventId}/reservations`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ seatIds: ['A1', 'A2'] })
      .expect(201);
    return { eventId, reservationId: (reservation.body as ReservationBody).id };
  };
  const settled = async (id: string) =>
    (
      await eventually(
        async () =>
          (await stack.http().get(`/reservations/${id}`).expect(200)).body as ReservationBody,
        (r) => r.status !== 'PENDING',
      )
    ).status;
  const seatStatuses = async (eventId: string) =>
    ((await stack.http().get(`/events/${eventId}/seats`).expect(200)).body as SeatBody[]).map(
      (s) => s.status,
    );
  /** Reads (and removes) what is on a queue, as an operator inspecting the DLQ would. */
  const drain = async (queue: string) => {
    const connection = await connect(stack.rabbit.getAmqpUrl());
    const channel = await connection.createChannel();
    const bodies: string[] = [];
    for (let message = await channel.get(queue, { noAck: true }); message;) {
      bodies.push(message.content.toString('utf8'));
      message = await channel.get(queue, { noAck: true });
    }
    await connection.close();
    return bodies;
  };
  const publishRaw = async (body: string) => {
    const connection = await connect(stack.rabbit.getAmqpUrl());
    const channel = await connection.createConfirmChannel();
    channel.sendToQueue(PAYMENT_QUEUE, Buffer.from(body), { persistent: true });
    await channel.waitForConfirms();
    await connection.close();
  };
  const reasonOf = async (id: string) => {
    const client = createMongoClient(mongoUri(stack.mongo));
    const all = await client.db().collection('reservations').find().toArray();
    await client.close();
    return all.find((r) => (r._id as { toHexString(): string }).toHexString() === id)
      ?.cancellationReason as string | undefined;
  };

  it('tries a transient failure again and confirms', async () => {
    const gateway = failing(new TransientPaymentError(), new TransientPaymentError());
    const worker = await stack.startWorker({}, gateway);
    const { reservationId, eventId } = await reserve();

    expect(await settled(reservationId)).toBe('CONFIRMED');
    expect(gateway.calls()).toBe(3);
    expect(await seatStatuses(eventId)).toEqual(['SOLD', 'SOLD', 'AVAILABLE', 'AVAILABLE']);
    await worker.stop();
  });

  it('follows the same path for an unexpected error', async () => {
    const gateway = failing(new Error('boom'));
    const worker = await stack.startWorker({}, gateway);
    const { reservationId } = await reserve();

    expect(await settled(reservationId)).toBe('CONFIRMED');
    expect(gateway.calls()).toBe(2);
    await worker.stop();
  });

  it('cancels with RETRIES_EXHAUSTED, frees the seats and keeps the message in the DLQ', async () => {
    const worker = await stack.startWorker({
      payment: {
        minLatencyMs: 0,
        maxLatencyMs: 20,
        declineRate: 0,
        transientErrorRate: 1,
        retryDelaysMs: [100, 200, 300],
        prefetch: 10,
      },
    });
    const { reservationId, eventId } = await reserve();

    expect(await settled(reservationId)).toBe('CANCELLED');
    expect(await reasonOf(reservationId)).toBe('RETRIES_EXHAUSTED');
    expect(await seatStatuses(eventId)).toEqual(Array<string>(4).fill('AVAILABLE'));
    const dead = await eventually(
      () => drain(PAYMENT_DLQ),
      (messages) => messages.length > 0,
    );
    expect(
      dead.map((body) => (JSON.parse(body) as { reservationId: string }).reservationId),
    ).toEqual([reservationId]);
    await worker.stop();
  });

  it('sends a malformed message straight to the DLQ', async () => {
    const worker = await stack.startWorker();
    await publishRaw('not json');

    const dead = await eventually(
      () => drain(PAYMENT_DLQ),
      (messages) => messages.length > 0,
    );
    expect(dead).toEqual(['not json']);
    await worker.stop();
  });
});
