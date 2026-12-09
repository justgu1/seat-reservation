import type { QueueDeclaration } from './rabbitmq';

export const PAYMENT_QUEUE = 'payment';
export const PAYMENT_DLQ = 'payment.dlq';

/** The retry queue of the nth retry (1-based). */
export const retryQueue = (attempt: number): string => `payment.retry.${String(attempt)}`;

/**
 * The payment queues: `payment`, one `payment.retry.<n>` per delay (a fixed TTL, then dead-letter
 * back to `payment`) and the `payment.dlq`, which nobody consumes.
 */
export function paymentTopology(retryDelaysMs: readonly number[]): QueueDeclaration[] {
  return [
    { name: PAYMENT_QUEUE },
    ...retryDelaysMs.map((delay, index) => ({
      name: retryQueue(index + 1),
      options: {
        messageTtl: delay,
        deadLetterExchange: '',
        deadLetterRoutingKey: PAYMENT_QUEUE,
      },
    })),
    { name: PAYMENT_DLQ },
  ];
}
