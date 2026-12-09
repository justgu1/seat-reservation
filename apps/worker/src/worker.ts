import { ProcessPayment, RelayOutbox } from '@seat/core';
import {
  createMongoAdapters,
  createMongoClient,
  isMongoReachable,
  type Log,
  PAYMENT_QUEUE,
  RabbitMessagePublisher,
  RabbitMq,
  SimulatedPaymentGateway,
  type WorkerConfig,
} from '@seat/infra';
import type { AddressInfo } from 'node:net';
import { startHealthServer } from './health-server';
import { PaymentConsumer } from './payment-consumer';
import { RelayLoop } from './relay-loop';

export interface Worker {
  /** The port of the health endpoints. */
  port: number;
  ready(): Promise<boolean>;
  /** Stops the consumer and the relay, lets what is running finish, closes the connections. */
  stop(): Promise<void>;
}

/** Wires the relay and the payment consumer onto one MongoDB and one RabbitMQ connection. */
export async function startWorker(config: WorkerConfig, log: Log): Promise<Worker> {
  const mongo = createMongoClient(config.mongodbUri);
  const adapters = createMongoAdapters(mongo);
  const rabbit = new RabbitMq(config.rabbitmqUrl, [PAYMENT_QUEUE], log);

  const relay = new RelayOutbox({
    outbox: adapters.outbox,
    publisher: new RabbitMessagePublisher(rabbit),
    clock: adapters.clock,
    leaseMs: config.relay.leaseMs,
  });
  const processPayment = new ProcessPayment({
    ...adapters,
    gateway: new SimulatedPaymentGateway(config.payment),
  });
  const consumer = new PaymentConsumer(processPayment, log);
  const relayLoop = new RelayLoop(relay, config.relay.intervalMs, log);

  const ready = async () => rabbit.isReady() && (await isMongoReachable(mongo));
  // First, so a probe gets an answer (not ready) while the broker is still unreachable.
  const health = await startHealthServer(config.port, ready);
  const stop = async () => {
    health.close();
    await relayLoop.stop();
    await rabbit.stop();
    await mongo.close();
  };

  try {
    await rabbit.consume(PAYMENT_QUEUE, config.payment.prefetch, consumer.handle);
    await rabbit.start();
    relayLoop.start();
  } catch (error) {
    await stop();
    throw error;
  }
  log('info', 'worker started');

  return { port: (health.address() as AddressInfo).port, ready, stop };
}
