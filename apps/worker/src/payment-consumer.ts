import { setTimeout as sleep } from 'node:timers/promises';
import type { ProcessPayment } from '@seat/core';
import type { Delivery, Log, Settlement } from '@seat/infra';
import { z } from 'zod';

const paymentMessage = z.object({ reservationId: z.uuid(), eventId: z.uuid() });

/** Waits before giving a failed delivery back, so a MongoDB outage does not spin the worker. */
const REQUEUE_DELAY_MS = 1000;

/**
 * Entry adapter of the `payment` queue: turns a delivery into a `ProcessPayment` and the result
 * into an ack. The ack comes after the commit, because the use case returns only then.
 */
export class PaymentConsumer {
  constructor(
    private readonly processPayment: ProcessPayment,
    private readonly log: Log,
  ) {}

  readonly handle = async ({ body }: Delivery): Promise<Settlement> => {
    const message = this.parse(body);
    if (!message) return 'drop';
    try {
      const result = await this.processPayment.execute(message.reservationId);
      this.log('info', 'payment processed', { reservationId: message.reservationId, result });
      return 'ack';
    } catch (error) {
      this.log('error', 'payment failed, will retry', {
        reservationId: message.reservationId,
        error: String(error),
      });
      await sleep(REQUEUE_DELAY_MS);
      return 'requeue';
    }
  };

  private parse(body: Buffer): z.infer<typeof paymentMessage> | null {
    try {
      return paymentMessage.parse(JSON.parse(body.toString('utf8')));
    } catch {
      this.log('error', 'malformed payment message dropped');
      return null;
    }
  }
}
