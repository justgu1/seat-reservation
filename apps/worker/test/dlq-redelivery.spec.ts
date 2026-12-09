import { type PaymentGateway, ProcessPayment, TransientPaymentError } from '@seat/core';
import { SimulatedPaymentGateway } from '@seat/infra';
import {
  reservationTelemetry,
  createMongoAdapters,
  createMongoClient,
  type Delivery,
  PAYMENT_DLQ,
} from '@seat/infra';
import { mongoUri } from '../../api/test/support/mongo';
import { PaymentConsumer } from '../src/payment-consumer';
import { startStack, type Stack } from './support/stack';

const RETRIES = 3;

describe('delivery of the last retry when the DLQ publish fails', () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await startStack();
  });
  afterAll(async () => {
    await stack.stop();
  });

  it('gives the delivery back, spending no retry, when the charges cannot be read', async () => {
    const event = (
      await stack
        .http()
        .post('/events')
        .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 2 })
        .expect(201)
    ).body as { id: string };
    const reservation = (
      await stack
        .http()
        .post(`/events/${event.id}/reservations`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ seatIds: ['A1'] })
        .expect(201)
    ).body as { id: string };
    const mongo = createMongoClient(mongoUri(stack.mongo));
    const away = () => Promise.reject(new Error('storage away'));
    const settings = { minLatencyMs: 0, maxLatencyMs: 0, declineRate: 0, transientErrorRate: 0 };
    const published: string[] = [];
    const consumer = new PaymentConsumer(
      new ProcessPayment({
        ...createMongoAdapters(mongo),
        gateway: new SimulatedPaymentGateway(settings, { find: away, keep: away }),
        observer: reservationTelemetry(() => undefined),
      }),
      {
        publish: (queue: string) => {
          published.push(queue);
          return Promise.resolve();
        },
      },
      [100],
      () => undefined,
    );

    const settlement = await consumer.handle({
      body: Buffer.from(JSON.stringify({ reservationId: reservation.id, eventId: event.id })),
      headers: {},
    });

    expect({ settlement, published }).toEqual({ settlement: 'requeue', published: [] });
    await mongo.close();
  });

  it('still puts the message in the DLQ on the redelivery', async () => {
    const event = (
      await stack
        .http()
        .post('/events')
        .send({ name: 'Show', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 2 })
        .expect(201)
    ).body as { id: string };
    const reservation = (
      await stack
        .http()
        .post(`/events/${event.id}/reservations`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ seatIds: ['A1'] })
        .expect(201)
    ).body as { id: string };

    const mongo = createMongoClient(mongoUri(stack.mongo));
    const gateway: PaymentGateway = {
      charge: () => Promise.reject(new TransientPaymentError()),
      find: () => Promise.resolve(null),
    };
    const published: string[] = [];
    let failNext = true;
    const router = {
      publish: (queue: string): Promise<void> => {
        if (queue === PAYMENT_DLQ && failNext) {
          failNext = false;
          return Promise.reject(new Error('broker blip'));
        }
        published.push(queue);
        return Promise.resolve();
      },
    };
    const consumer = new PaymentConsumer(
      new ProcessPayment({
        ...createMongoAdapters(mongo),
        gateway,
        observer: reservationTelemetry(() => undefined),
      }),
      router,
      [1, 2, 3].map(() => 100),
      () => undefined,
    );
    const lastRetry: Delivery = {
      body: Buffer.from(JSON.stringify({ reservationId: reservation.id, eventId: event.id })),
      headers: { 'x-attempt': RETRIES },
    };

    const first = await consumer.handle(lastRetry);
    const second = await consumer.handle(lastRetry);

    expect({ first, second, published }).toEqual({
      first: 'requeue',
      second: 'ack',
      published: [PAYMENT_DLQ],
    });
    await mongo.close();
  }, 60_000);
});
