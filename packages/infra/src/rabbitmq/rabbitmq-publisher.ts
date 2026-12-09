import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import type { MessagePublisher, ReservationCreated } from '@seat/core';
import { PAYMENT_QUEUE } from './payment-topology';
import type { RabbitMq } from './rabbitmq';
import { contextOf, SCOPE } from '../telemetry/trace-context';

/** What the worker reads from the `payment` queue. */
export interface PaymentMessage {
  reservationId: string;
  eventId: string;
}

/**
 * Publishes `ReservationCreated` to the `payment` queue, with the trace context in a header. The
 * relay runs on no request, so the trace of the reservation is taken up again from the message:
 * the wait in the outbox, then the publishing (ADR 0012).
 */
export class RabbitMessagePublisher implements MessagePublisher {
  constructor(private readonly rabbit: RabbitMq) {}

  publish(message: ReservationCreated): Promise<void> {
    // With the broker away the relay tries again and again: those attempts, refused at once,
    // would pile spans up in the trace of the reservation.
    if (!this.rabbit.isReady()) return this.send(message);
    const { traceparent, createdAt } = message;
    return context.with(contextOf(traceparent), () => {
      const tracer = trace.getTracer(SCOPE);
      tracer.startSpan('outbox wait', { startTime: createdAt }).end();
      return tracer.startActiveSpan('outbox relay', async (span) => {
        try {
          await this.send(message);
        } catch (error) {
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      });
    });
  }

  private send({ id, reservationId, eventId, traceparent }: ReservationCreated): Promise<void> {
    const body: PaymentMessage = { reservationId, eventId };
    return this.rabbit.publish(PAYMENT_QUEUE, Buffer.from(JSON.stringify(body)), {
      messageId: id,
      type: 'ReservationCreated',
      contentType: 'application/json',
      // Replaced by the instrumentation of the publishing, which is a child of this span.
      headers: traceparent === null ? {} : { traceparent },
    });
  }
}
