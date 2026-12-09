import {
  type Channel,
  type ChannelModel,
  type ConfirmChannel,
  connect,
  type ConsumeMessage,
  type Options,
  type RecoveringChannelModel,
} from 'amqplib';
import type { Log } from '../log';
import { PUBLISHED_AT_HEADER, traceQueueWait } from './queue-wait';

/** What to do with a delivery once handled: acknowledge it or give it back. */
export type Settlement = 'ack' | 'requeue';

/** A queue to declare (durable) and its extra options, such as a TTL and a dead-letter target. */
export interface QueueDeclaration {
  name: string;
  options?: Options.AssertQueue;
}

export interface Delivery {
  body: Buffer;
  headers: Record<string, unknown>;
}

export type DeliveryHandler = (delivery: Delivery) => Promise<Settlement>;

interface Subscription {
  queue: string;
  prefetch: number;
  handler: DeliveryHandler;
}

const RECOVERY = { initialDelay: 200, maxDelay: 5000 };

/**
 * One RabbitMQ connection that recovers by itself: queues are declared, the publisher-confirm
 * channel opened and the consumers resumed after every (re)connect. While it is down,
 * `publish` rejects at once and `isReady` is false.
 */
export class RabbitMq {
  private connection: RecoveringChannelModel | null = null;
  private publisher: ConfirmChannel | null = null;
  private readonly subscriptions: Subscription[] = [];
  private readonly inFlight = new Set<Promise<void>>();
  private consumers: { channel: Channel; tag: string }[] = [];
  private stopping = false;

  constructor(
    private readonly url: string,
    private readonly queues: QueueDeclaration[],
    private readonly log: Log,
  ) {}

  async start(): Promise<void> {
    const connection = await connect(this.url, {
      recovery: {
        ...RECOVERY,
        waitForConnect: false,
        setup: (model: ChannelModel) => this.setup(model),
      },
    });
    connection.on('error', (error) => {
      this.log('warn', 'rabbitmq connection error', { error: error.message });
    });
    connection.on('disconnect', () => {
      this.publisher = null;
      this.log('warn', 'rabbitmq disconnected');
    });
    this.connection = connection;
    await connection.waitForConnect();
  }

  /** Connected, with the queues declared and the consumers running. */
  isReady(): boolean {
    return this.publisher !== null;
  }

  /** Resolves when the broker confirmed the message as persisted on the queue. */
  publish(queue: string, body: Buffer, options: Options.Publish): Promise<void> {
    const channel = this.publisher;
    if (!channel) return Promise.reject(new Error('RabbitMQ is unavailable'));
    return new Promise((resolve, reject) => {
      const headers = { ...(options.headers as object), [PUBLISHED_AT_HEADER]: Date.now() };
      const sent = { ...options, headers, persistent: true };
      channel.sendToQueue(queue, body, sent, (error: unknown) => {
        if (error) reject(error instanceof Error ? error : new Error('message not confirmed'));
        else resolve();
      });
    });
  }

  /** Starts now if connected and again after every reconnect. */
  async consume(queue: string, prefetch: number, handler: DeliveryHandler): Promise<void> {
    const subscription = { queue, prefetch, handler };
    this.subscriptions.push(subscription);
    if (this.isReady() && this.connection) await this.subscribe(this.connection, subscription);
  }

  /** Stops taking deliveries, lets the ones being handled finish and closes. */
  async stop(): Promise<void> {
    this.stopping = true;
    await Promise.allSettled(this.consumers.map(({ channel, tag }) => channel.cancel(tag)));
    await Promise.allSettled([...this.inFlight]);
    await this.connection?.close();
  }

  private async setup(model: ChannelModel): Promise<void> {
    const opened: Channel[] = [];
    // Consumers of the previous connection died with it: only the ones of this attempt count.
    this.consumers = [];
    try {
      const channel = await model.createConfirmChannel();
      opened.push(channel);
      channel.on('error', (error) => {
        this.log('warn', 'rabbitmq channel error', { error: error.message });
      });
      for (const { name, options } of this.queues) {
        await channel.assertQueue(name, { ...options, durable: true });
      }
      for (const subscription of this.subscriptions) {
        opened.push(await this.subscribe(model, subscription));
      }
      this.publisher = channel;
      this.log('info', 'rabbitmq ready');
    } catch (error) {
      // The next attempt starts from nothing: nothing opened here may keep consuming.
      await Promise.allSettled(opened.map((channel) => channel.close()));
      this.consumers = [];
      throw error;
    }
  }

  private async subscribe(model: Pick<ChannelModel, 'createChannel'>, s: Subscription) {
    const channel = await model.createChannel();
    channel.on('error', (error) => {
      this.log('warn', 'rabbitmq consumer channel error', { error: error.message });
    });
    await channel.prefetch(s.prefetch);
    const { consumerTag } = await channel.consume(s.queue, (message) => {
      if (!message || this.stopping) return;
      const work = this.handle(s.handler, message, channel).finally(() => {
        this.inFlight.delete(work);
      });
      this.inFlight.add(work);
    });
    this.consumers.push({ channel, tag: consumerTag });
    return channel;
  }

  private async handle(
    handler: DeliveryHandler,
    message: ConsumeMessage,
    channel: Pick<ConfirmChannel, 'ack' | 'nack'>,
  ): Promise<void> {
    const headers = message.properties.headers ?? {};
    // A redelivery was not waiting all along: it had been taken and given back.
    if (!message.fields.redelivered) traceQueueWait(headers);
    const settlement = await handler({ body: message.content, headers }).catch((error: unknown) => {
      this.log('error', 'delivery handler failed', { error: String(error) });
      return 'requeue' as const;
    });
    try {
      if (settlement === 'ack') channel.ack(message);
      else channel.nack(message, false, true);
    } catch (error) {
      // The channel closed meanwhile: the broker redelivers.
      this.log('warn', 'could not settle a delivery', { error: String(error) });
    }
  }
}
