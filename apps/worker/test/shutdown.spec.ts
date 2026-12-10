import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { mongoUri } from '../../api/test/support/mongo';
import { eventually, startStack, type Stack } from './support/stack';

// Runs the compiled process, as the container does; `npm test` builds it first.
const MAIN = join(__dirname, '../dist/main.js');
const PAYMENT_MS = 3000;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('SIGTERM on the worker process', () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await startStack();
  });
  afterAll(async () => {
    await stack.stop();
  });

  it('finishes the payment in flight, acknowledges it and exits cleanly', async () => {
    const child = spawn(process.execPath, [MAIN], {
      env: {
        PATH: process.env.PATH,
        MONGODB_URI: mongoUri(stack.mongo),
        RABBITMQ_URL: stack.rabbit.getAmqpUrl(),
        PORT: String(await freePort()),
        RELAY_INTERVAL_MS: '50',
        PAYMENT_MIN_LATENCY_MS: String(PAYMENT_MS),
        PAYMENT_MAX_LATENCY_MS: String(PAYMENT_MS),
        PAYMENT_DECLINE_RATE: '0',
      },
      stdio: 'ignore',
    });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => {
        child.on('exit', (code, signal) => {
          resolve({ code, signal });
        });
      },
    );
    try {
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
      // Until the payment is in flight, however long the process takes to start.
      await eventually(
        () => stack.paymentAttemptsOf(reservation.id),
        (attempts) => attempts === 1,
        30_000,
      );
      const before = await stack.http().get(`/reservations/${reservation.id}`).expect(200);
      expect((before.body as { status: string }).status).toBe('PENDING');

      child.kill('SIGTERM');

      expect(await exited).toEqual({ code: 0, signal: null });
      const after = await stack.http().get(`/reservations/${reservation.id}`).expect(200);
      expect((after.body as { status: string }).status).toBe('CONFIRMED');
    } finally {
      child.kill('SIGKILL');
    }
  }, 60_000);
});
