import type { QueueDeclaration } from './rabbitmq';

export const PAYMENT_QUEUE = 'payment';
export const PAYMENT_DLQ = 'payment.dlq';

/**
 * The retry queue of the nth retry (1-based). The delay is in the name because it is the queue's
 * TTL, which RabbitMQ does not let change: new delays mean new queues, and the old ones drain.
 */
export const retryQueue = (attempt: number, delayMs: number): string =>
  `payment.retry.${String(attempt)}.${String(delayMs)}`;

/**
 * The payment queues: `payment`, one `payment.retry.<n>.<delay>` per delay (a fixed TTL, then dead-letter
 * back to `payment`) and the `payment.dlq`, which nobody consumes.
 */
export function paymentTopology(retryDelaysMs: readonly number[]): QueueDeclaration[] {
  return [
    { name: PAYMENT_QUEUE },
    ...retryDelaysMs.map((delay, index) => ({
      name: retryQueue(index + 1, delay),
      options: {
        messageTtl: delay,
        deadLetterExchange: '',
        deadLetterRoutingKey: PAYMENT_QUEUE,
      },
    })),
    { name: PAYMENT_DLQ },
  ];
}
