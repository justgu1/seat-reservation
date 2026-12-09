import {
  EXPIRATION_BATCH,
  ExpireHolds,
  type PaymentGateway,
  ProcessPayment,
  type ProcessPaymentDeps,
  RelayOutbox,
} from '@seat/core';
import {
  createMongoAdapters,
  createMongoClient,
  isMongoReachable,
  type Log,
  observeOutbox,
  PAYMENT_QUEUE,
  paymentTopology,
  RabbitMessagePublisher,
  RabbitMq,
  reservationTelemetry,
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
  deps: ConstructorParameters<typeof ExpireHolds>[0],
  log: Log,
): PollingLoop {
  const expireHolds = new ExpireHolds(deps);
  const step = async () => {
    const { found, expired } = await expireHolds.step();
    if (expired > 0) log('info', 'holds expired', { count: expired });
    return found === EXPIRATION_BATCH && expired > 0;
  };
  return new PollingLoop('hold expiration', step, config.expiration.intervalMs, log);
}

function buildConsumer(
  config: WorkerConfig,
  { rabbit, log, gateway }: { rabbit: RabbitMq; log: Log; gateway: PaymentGateway | undefined },
  deps: ReturnType<typeof createMongoAdapters> & { observer: ProcessPaymentDeps['observer'] },
): PaymentConsumer {
  const processPayment = new ProcessPayment({
    ...deps,
    gateway: gateway ?? new SimulatedPaymentGateway(config.payment, deps.gatewayCharges),
    onGatewayError: (error) => {
      log('error', 'payment gateway failed', { error: String(error) });
    },
  });
  return new PaymentConsumer(processPayment, rabbit, config.payment.retryDelaysMs, log);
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

  const observer = reservationTelemetry(log);
  const consumer = buildConsumer(config, { rabbit, log, gateway }, { ...adapters, observer });
  const relayLoop = buildRelayLoop(config, adapters, rabbit, log);
  const expirationLoop = buildExpirationLoop(config, { ...adapters, observer }, log);

  const ready = async () => rabbit.isReady() && (await isMongoReachable(mongo));
  // First, so a probe gets an answer (not ready) while the broker is still unreachable.
  const health = await startHealthServer(config.port, ready);
  // Before the broker: a backlog that piles up because it is away is the one worth seeing.
  const stopObserving = observeOutbox(adapters.outbox, adapters.clock);
  const stop = async () => {
    health.close();
    stopObserving();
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
