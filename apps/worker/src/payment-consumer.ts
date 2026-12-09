import { setTimeout as sleep } from 'node:timers/promises';
import type { ProcessPayment } from '@seat/core';
import { type Delivery, type Log, PAYMENT_DLQ, retryQueue, type Settlement } from '@seat/infra';
import type { Options } from 'amqplib';
import { z } from 'zod';

const paymentMessage = z.object({ reservationId: z.uuid(), eventId: z.uuid() });
type PaymentMessage = z.infer<typeof paymentMessage>;

/** Header with the number of retries a message already had. */
const ATTEMPT_HEADER = 'x-attempt';

/** Waits before giving a failed delivery back, so a MongoDB outage does not spin the worker. */
const REQUEUE_DELAY_MS = 1000;

/** Where a message goes once the `payment` queue is done with it: a retry queue or the DLQ. */
export interface PaymentRouter {
  /** Resolves when the broker confirmed the message. */
  publish(queue: string, body: Buffer, options: Options.Publish): Promise<void>;
}

/**
 * Entry adapter of the `payment` queue: turns a delivery into a `ProcessPayment` and the result
 * into an ack, a retry or the DLQ. The ack comes after the commit, or after the broker confirmed
 * the message sent on, because the use case returns only then.
 */
export class PaymentConsumer {
  constructor(
    private readonly processPayment: ProcessPayment,
    private readonly router: PaymentRouter,
    private readonly retryDelaysMs: readonly number[],
    private readonly log: Log,
  ) {}

  readonly handle = async (delivery: Delivery): Promise<Settlement> => {
    const message = this.parse(delivery.body);
    try {
      if (!message) await this.sendToDlq(delivery, 'malformed');
      else await this.process(message, delivery);
      return 'ack';
    } catch (error) {
      this.log('error', 'payment delivery failed, will be redelivered', { error: String(error) });
      await sleep(REQUEUE_DELAY_MS);
      return 'requeue';
    }
  };

  private async process(message: PaymentMessage, delivery: Delivery): Promise<void> {
    const { reservationId } = message;
    const attempt = attemptOf(delivery) + 1;
    const result = await this.processPayment.execute(reservationId, attempt);
    if (result === 'RETRIES_EXHAUSTED') {
      await this.sendToDlqAfterRedelivery(message, delivery);
      return;
    }
    if (result === 'APPROVAL_DISCARDED') {
      this.log('warn', 'approval discarded', {
        reservationId,
        reason: 'reservation already cancelled',
      });
    }
    if (result === 'TRANSIENT_FAILURE') await this.retryOrGiveUp(message, delivery);
    else if (result === 'IGNORED') this.log('info', 'payment ignored', { reservationId });
  }

  private async retryOrGiveUp({ reservationId }: PaymentMessage, delivery: Delivery) {
    const attempt = attemptOf(delivery);
    const next = attempt + 1;
    const delay = this.retryDelaysMs[attempt];
    if (delay !== undefined) {
      const options = this.options(delivery, next);
      await this.router.publish(retryQueue(next, delay), delivery.body, options);
      this.log('warn', 'payment will be retried', { reservationId, retry: next });
      return;
    }
    // Cancel first, as it is idempotent: a failure after it cannot pile copies up in the DLQ.
    const result = await this.processPayment.giveUp(reservationId, next);
    // Already ended (confirmed, or expired): nothing failed, so nothing for the DLQ.
    if (result !== 'CANCELLED') return;
    await this.sendToDlq(delivery, 'retries-exhausted');
    this.log('error', 'payment retries exhausted', { reservationId });
  }

  /** The reason travels with the copy, so the DLQ can be read without correlating logs. */
  private async sendToDlq(delivery: Delivery, reason: string): Promise<void> {
    await this.router.publish(
      PAYMENT_DLQ,
      delivery.body,
      this.options(delivery, attemptOf(delivery), reason),
    );
  }

  /**
   * The last retry cancelled the reservation, but the DLQ publish failed and the message came
   * back: the reservation is already cancelled, so only the DLQ copy is missing.
   */
  private async sendToDlqAfterRedelivery({ reservationId }: PaymentMessage, delivery: Delivery) {
    const attempt = attemptOf(delivery);
    if (attempt < this.retryDelaysMs.length) {
      // Not the last attempt, so it is not this delivery that exhausted the retries (a chain made
      // for longer delays, or a copy of one already given up): nothing to add to the DLQ.
      this.log('warn', 'payment of a cancelled reservation ignored', { reservationId, attempt });
      return;
    }
    // At-least-once, like the rest of the queue: if the ack of an earlier copy was lost, this is a
    // second copy of the same message in the DLQ. Whoever reads the DLQ must tolerate that.
    await this.sendToDlq(delivery, 'retries-exhausted');
    this.log('error', 'payment retries exhausted', { reservationId });
  }

  /** Keeps the trace context and the attempt; the broker's own `x-death` would only pile up. */
  private options(
    { headers }: Delivery,
    attempt = attemptOf({ headers }),
    dlqReason?: string,
  ): Options.Publish {
    const { traceparent } = headers;
    return {
      contentType: 'application/json',
      headers: {
        ...(typeof traceparent === 'string' ? { traceparent } : {}),
        [ATTEMPT_HEADER]: attempt,
        ...(dlqReason ? { 'x-dlq-reason': dlqReason } : {}),
      },
    };
  }

  private parse(body: Buffer): PaymentMessage | null {
    try {
      return paymentMessage.parse(JSON.parse(body.toString('utf8')));
    } catch {
      this.log('error', 'malformed payment message sent to the DLQ');
      return null;
    }
  }
}

function attemptOf({ headers }: Pick<Delivery, 'headers'>): number {
  const attempt = Number(headers[ATTEMPT_HEADER]);
  return Number.isInteger(attempt) && attempt > 0 ? attempt : 0;
}
