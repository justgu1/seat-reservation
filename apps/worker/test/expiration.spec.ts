import type { PaymentGateway, PaymentOutcome } from '@seat/core';
import type { Log } from '@seat/infra';
import { eventually, startStack, type Stack } from './support/stack';

interface ReservationBody {
  id: string;
  status: string;
}
interface SeatBody {
  id: string;
  status: string;
}

/** A gateway that does not answer until the test says so. */
function silent(): PaymentGateway & { answer: (outcome: PaymentOutcome) => void } {
  const waiting: ((outcome: PaymentOutcome) => void)[] = [];
  return {
    charge: () => new Promise<PaymentOutcome>((resolve) => waiting.push(resolve)),
    find: () => Promise.resolve(null),
    answer: (outcome) => {
      for (const resolve of waiting.splice(0)) resolve(outcome);
    },
  };
}

describe('hold expiration', () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await startStack(1);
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
  const statusOf = async (id: string) =>
    ((await stack.http().get(`/reservations/${id}`).expect(200)).body as ReservationBody).status;
  const settled = (id: string) =>
    eventually(
      () => statusOf(id),
      (status) => status !== 'PENDING',
    );
  const seatStatuses = async (eventId: string) =>
    ((await stack.http().get(`/events/${eventId}/seats`).expect(200)).body as SeatBody[]).map(
      (s) => s.status,
    );
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('cancels a reservation the payment never answered and frees its seats', async () => {
    const gateway = silent();
    const worker = await stack.startWorker({}, gateway);
    const { eventId, reservationId } = await reserve();

    expect(await settled(reservationId)).toBe('CANCELLED');
    expect(await stack.cancellationReasonOf(reservationId)).toBe('HOLD_EXPIRED');
    expect(await seatStatuses(eventId)).toEqual(Array<string>(4).fill('AVAILABLE'));
    gateway.answer('DECLINED');
    await worker.stop();
  });

  it('discards an approval that arrives after the expiration, and logs it', async () => {
    const logs: { level: string; message: string }[] = [];
    const log: Log = (level, message) => logs.push({ level, message });
    const gateway = silent();
    const worker = await stack.startWorker({}, gateway, log);
    const { eventId, reservationId } = await reserve();
    await settled(reservationId);

    gateway.answer('APPROVED');
    await eventually(
      () => Promise.resolve(logs.filter((entry) => entry.message === 'approval discarded')),
      (found) => found.length > 0,
    );

    expect(logs).toContainEqual({ level: 'warn', message: 'approval discarded' });
    expect(await statusOf(reservationId)).toBe('CANCELLED');
    expect(await seatStatuses(eventId)).toEqual(Array<string>(4).fill('AVAILABLE'));
    await worker.stop();
  });

  it('looks for an approval when it gives up on a reservation that expired meanwhile', async () => {
    const logs: string[] = [];
    let calls = 0;
    let fail: () => void = () => undefined;
    // The answer of the last attempt is lost, though the provider approved the charge.
    const gateway: PaymentGateway = {
      charge: () => {
        if (++calls === 1) return Promise.reject(new Error('no answer'));
        return new Promise((_resolve, reject) => {
          fail = () => {
            reject(new Error('no answer'));
          };
        });
      },
      find: () => Promise.resolve('APPROVED'),
    };
    const payment = {
      minLatencyMs: 0,
      maxLatencyMs: 0,
      declineRate: 0,
      transientErrorRate: 0,
      retryDelaysMs: [100],
      prefetch: 10,
    };
    const worker = await stack.startWorker({ payment }, gateway, (_level, message) =>
      logs.push(message),
    );
    const { reservationId } = await reserve();
    await settled(reservationId);

    fail();
    await eventually(
      () => Promise.resolve(logs),
      (found) => found.includes('approval discarded'),
      5000,
    );

    expect(logs).toContain('approval discarded');
    await worker.stop();
  });

  it('expires with RabbitMQ down, and ignores the message when it returns', async () => {
    const worker = await stack.startWorker();
    stack.broker.down();
    const { eventId, reservationId } = await reserve();

    expect(await settled(reservationId)).toBe('CANCELLED');
    expect(await stack.cancellationReasonOf(reservationId)).toBe('HOLD_EXPIRED');
    expect(await seatStatuses(eventId)).toEqual(Array<string>(4).fill('AVAILABLE'));

    stack.broker.up();
    await pause(1000);
    expect(await statusOf(reservationId)).toBe('CANCELLED');
    await worker.stop();
  });

  it('expires a reservation once, with several workers sweeping', async () => {
    const gateway = silent();
    const workers = await Promise.all([1, 2, 3].map(() => stack.startWorker({}, gateway)));
    const { eventId, reservationId } = await reserve();

    expect(await settled(reservationId)).toBe('CANCELLED');
    await pause(300);
    expect(await stack.cancellationReasonOf(reservationId)).toBe('HOLD_EXPIRED');
    expect(await seatStatuses(eventId)).toEqual(Array<string>(4).fill('AVAILABLE'));
    gateway.answer('DECLINED');
    await Promise.all(workers.map((worker) => worker.stop()));
  });
});
