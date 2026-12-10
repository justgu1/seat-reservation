import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RabbitMQContainer, type StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { PaymentGateway } from '@seat/core';
import { createMongoClient, type Log, type WorkerConfig } from '@seat/infra';
import request from 'supertest';
import { createApiApp } from '../../../api/src/app';
import { migrate, mongoUri, startMongo } from '../../../api/test/support/mongo';
import { startWorker, type Worker } from '../../src/worker';
import { startToggleProxy } from './toggle-proxy';

type Settings = Partial<Pick<WorkerConfig, 'payment' | 'relay' | 'expiration'>>;

/** The exact RabbitMQ image, digest included, that compose.yaml runs. */
function composeRabbitImage(): string {
  const compose = readFileSync(join(__dirname, '../../../../compose.yaml'), 'utf8');
  const image = /image: (rabbitmq:\S+)/.exec(compose)?.[1];
  if (!image) throw new Error('compose.yaml has no rabbitmq image');
  return image;
}

const FAST: Required<Settings> = {
  payment: {
    minLatencyMs: 0,
    maxLatencyMs: 20,
    declineRate: 0,
    transientErrorRate: 0,
    retryDelaysMs: [100, 200, 300],
    prefetch: 10,
  },
  relay: { intervalMs: 50, leaseMs: 2000 },
  expiration: { intervalMs: 50 },
};

export interface Stack {
  mongo: StartedMongoDBContainer;
  rabbit: StartedRabbitMQContainer;
  /** Between the workers and the broker, so the broker can be taken away. */
  broker: Awaited<ReturnType<typeof startToggleProxy>>;
  http: () => ReturnType<typeof request>;
  /** A worker over this stack, with fast timings unless told otherwise. */
  startWorker: (settings?: Settings, gateway?: PaymentGateway, log?: Log) => Promise<Worker>;
  /** Why a reservation is CANCELLED, read from MongoDB: the API does not expose it. */
  cancellationReasonOf: (reservationId: string) => Promise<string | null>;
  /** How many times the gateway was asked to pay it: counted before it answers. */
  paymentAttemptsOf: (reservationId: string) => Promise<number>;
  stop: () => Promise<void>;
}

/** Past the default 30 s: every suite starts its containers at the same time. */
export const startRabbit = () =>
  new RabbitMQContainer(composeRabbitImage()).withStartupTimeout(120_000).start();

/** The API, MongoDB and RabbitMQ for real; workers are started by each test. */
export async function startStack(holdTtlSeconds = 120): Promise<Stack> {
  const [mongo, rabbit] = await Promise.all([startMongo(), startRabbit()]);
  migrate(mongoUri(mongo));
  const broker = await startToggleProxy(rabbit.getHost(), rabbit.getMappedPort(5672));
  const app = await createApiApp({ mongodbUri: mongoUri(mongo), port: 0, holdTtlSeconds });
  await app.init();
  const server = app.getHttpServer() as Parameters<typeof request>[0];
  const workers: Worker[] = [];
  const documentOf = async (reservationId: string) => {
    const client = createMongoClient(mongoUri(mongo));
    try {
      const all = await client.db().collection('reservations').find().toArray();
      return all.find((r) => (r._id as { toHexString(): string }).toHexString() === reservationId);
    } finally {
      await client.close();
    }
  };

  return {
    mongo,
    rabbit,
    broker,
    http: () => request(server),
    startWorker: async (settings = {}, gateway, log = () => undefined) => {
      const worker = await startWorker(
        {
          mongodbUri: mongoUri(mongo),
          rabbitmqUrl: `amqp://guest:guest@127.0.0.1:${String(broker.port)}`,
          port: 0,
          ...FAST,
          ...settings,
        },
        log,
        gateway,
      );
      workers.push(worker);
      return worker;
    },
    cancellationReasonOf: async (reservationId) => {
      const found = await documentOf(reservationId);
      return (found?.cancellationReason as string | null | undefined) ?? null;
    },
    paymentAttemptsOf: async (reservationId) => {
      const found = await documentOf(reservationId);
      return (found?.paymentAttempts as number | undefined) ?? 0;
    },
    stop: async () => {
      await Promise.all(workers.map((worker) => worker.stop()));
      await app.close();
      broker.close();
      await Promise.all([mongo.stop(), rabbit.stop()]);
    },
  };
}

export async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
