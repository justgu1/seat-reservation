import {
  EXPIRATION_BATCH,
  ExpireHolds,
  type PaymentGateway,
  ProcessPayment,
  RelayOutbox,
} from '@seat/core';
import {
  createMongoAdapters,
  createMongoClient,
  isMongoReachable,
  type Log,
  PAYMENT_QUEUE,
  paymentTopology,
  RabbitMessagePublisher,
  RabbitMq,
  SimulatedPaymentGateway,
  type WorkerConfig,
} from '@seat/infra';
import type { AddressInfo } from 'node:net';
import { startHealthServer } from './health-server';
import { PaymentConsumer } from './payment-consumer';
import { PollingLoop } from './polling-loop';

export interface Worker {
  /** The port of the health endpoints. */
  port: number;
  ready(): Promise<boolean>;
  /** Stops the consumer, the relay and the expiration sweep, lets what is running finish, closes the connections. */
  stop(): Promise<void>;
}

function buildRelayLoop(
  config: WorkerConfig,
  adapters: ReturnType<typeof createMongoAdapters>,
  rabbit: RabbitMq,
  log: Log,
): PollingLoop {
  const relay = new RelayOutbox({
    outbox: adapters.outbox,
    publisher: new RabbitMessagePublisher(rabbit),
    clock: adapters.clock,
    leaseMs: config.relay.leaseMs,
  });
  const step = async () => (await relay.step()) === 'PUBLISHED';
  return new PollingLoop('outbox relay', step, config.relay.intervalMs, log);
}

function buildExpirationLoop(
  config: WorkerConfig,
  adapters: ReturnType<typeof createMongoAdapters>,
  log: Log,
): PollingLoop {
  const expireHolds = new ExpireHolds(adapters);
  const step = async () => {
    const { found, expired } = await expireHolds.step();
    if (expired > 0) log('info', 'holds expired', { count: expired });
    return found === EXPIRATION_BATCH && expired > 0;
  };
  return new PollingLoop('hold expiration', step, config.expiration.intervalMs, log);
}

/** Wires the relay, the expiration sweep and the payment consumer onto one MongoDB and one RabbitMQ connection. */
export async function startWorker(
  config: WorkerConfig,
  log: Log,
  gateway?: PaymentGateway,
): Promise<Worker> {
  const mongo = createMongoClient(config.mongodbUri);
  const adapters = createMongoAdapters(mongo);
  const rabbit = new RabbitMq(
    config.rabbitmqUrl,
    paymentTopology(config.payment.retryDelaysMs),
    log,
  );

  const processPayment = new ProcessPayment({
    ...adapters,
    gateway: gateway ?? new SimulatedPaymentGateway(config.payment),
    onGatewayError: (error) => {
      log('error', 'payment gateway failed', { error: String(error) });
    },
  });
  const consumer = new PaymentConsumer(processPayment, rabbit, config.payment.retryDelaysMs, log);
  const relayLoop = buildRelayLoop(config, adapters, rabbit, log);
  const expirationLoop = buildExpirationLoop(config, adapters, log);

  const ready = async () => rabbit.isReady() && (await isMongoReachable(mongo));
  // First, so a probe gets an answer (not ready) while the broker is still unreachable.
  const health = await startHealthServer(config.port, ready);
  const stop = async () => {
    health.close();
    await Promise.allSettled([relayLoop.stop(), expirationLoop.stop()]);
    // Whatever the broker does, MongoDB is closed once the work in flight is done.
    await rabbit.stop().finally(() => mongo.close());
  };

  try {
    await rabbit.consume(PAYMENT_QUEUE, config.payment.prefetch, consumer.handle);
    await rabbit.start();
    relayLoop.start();
    expirationLoop.start();
  } catch (error) {
    // The failure to start is the one worth reporting, not one of the cleanup.
    await stop().catch(() => undefined);
    throw error;
  }
  log('info', 'worker started');

  return { port: (health.address() as AddressInfo).port, ready, stop };
}
