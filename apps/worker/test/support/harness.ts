import type { StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { FakeCollector } from '../../../api/test/support/fake-collector';
import { migrate, mongoUri, startMongo } from '../../../api/test/support/mongo';
import { kill, type Running, startProcess } from './processes';
import { eventually, startRabbit } from './stack';
import { startToggleProxy } from './toggle-proxy';

const FAST_PAYMENT = {
  PAYMENT_MIN_LATENCY_MS: '0',
  PAYMENT_MAX_LATENCY_MS: '10',
  PAYMENT_DECLINE_RATE: '0',
  PAYMENT_RETRY_DELAYS_MS: '100,200',
  RELAY_INTERVAL_MS: '50',
};

/**
 * The compiled processes over a real MongoDB and RabbitMQ, exporting to a collector of each
 * test. Registers the hooks: call it inside a `describe`.
 */
export function useProcesses() {
  let mongo: StartedMongoDBContainer;
  let rabbit: StartedRabbitMQContainer;
  let collector: FakeCollector;
  let running: Running[] = [];
  const proxies: Awaited<ReturnType<typeof startToggleProxy>>[] = [];

  beforeAll(async () => {
    [mongo, rabbit] = await Promise.all([startMongo(), startRabbit()]);
    migrate(mongoUri(mongo));
  }, 180_000);
  afterAll(async () => {
    await Promise.all([mongo.stop(), rabbit.stop()]);
  });
  beforeEach(async () => {
    collector = await FakeCollector.start();
  });
  afterEach(async () => {
    await Promise.all(running.map(kill));
    running = [];
    for (const proxy of proxies.splice(0)) proxy.close();
    await collector.stop();
  });

  const start = async (name: 'api' | 'worker', env: Record<string, string> = {}) => {
    const process = await startProcess(name, collector, {
      MONGODB_URI: mongoUri(mongo),
      ...(name === 'worker' ? { RABBITMQ_URL: rabbit.getAmqpUrl(), ...FAST_PAYMENT } : {}),
      ...env,
    });
    running.push(process);
    return process;
  };
  const post = async (api: Running, path: string, body: unknown, key?: string) => {
    const response = await fetch(`${api.base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as { id: string } };
  };
  const reserve = async (api: Running, key: string = crypto.randomUUID()) => {
    const event = await post(api, '/events', {
      name: 'Show',
      startsAt: '2027-09-01T20:00:00Z',
      rows: 1,
      seatsPerRow: 2,
    });
    const path = `/events/${event.body.id}/reservations`;
    const reservation = await post(api, path, { seatIds: ['A1'] }, key);
    return { path, key, reservationId: reservation.body.id };
  };
  /** A proxy in front of the broker, so that it can be taken away; closed after the test. */
  const brokerProxy = async () => {
    const proxy = await startToggleProxy(rabbit.getHost(), rabbit.getMappedPort(5672));
    proxies.push(proxy);
    return { ...proxy, url: `amqp://guest:guest@127.0.0.1:${String(proxy.port)}` };
  };
  /** The final status, waiting while it is PENDING. */
  const statusOf = async (api: Running, id: string) =>
    eventually(
      async () =>
        ((await (await fetch(`${api.base}/reservations/${id}`)).json()) as { status: string })
          .status,
      (status) => status !== 'PENDING',
    );

  return {
    mongo: () => mongo,
    rabbit: () => rabbit,
    collector: () => collector,
    start,
    post,
    reserve,
    statusOf,
    brokerProxy,
  };
}
