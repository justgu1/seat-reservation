import { context, type Context, SpanKind, trace } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import type { MessagePublisher, ReservationCreated } from '@seat/core';
import { PAYMENT_QUEUE } from './payment-topology';
import type { RabbitMq } from './rabbitmq';
import { contextOf, SCOPE, traceparentOf } from '../telemetry/trace-context';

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

  /**
   * Nothing is recorded unless the broker confirms: while it refuses or is away, the relay tries
   * again and again, and each attempt would add to the trace. So the spans are the application's
   * own (the instrumentation is silenced), and only a confirmed publish ends them.
   */
  async publish(message: ReservationCreated): Promise<void> {
    const parent = contextOf(message.traceparent);
    const tracer = trace.getTracer(SCOPE);
    const startTime = Date.now();
    const relay = tracer.startSpan('outbox relay', { kind: SpanKind.PRODUCER, startTime }, parent);
    await this.send(message, trace.setSpan(parent, relay));
    tracer.startSpan('outbox wait', { startTime: message.createdAt }, parent).end(startTime);
    relay.end();
  }

  private send(message: ReservationCreated, relayed: Context): Promise<void> {
    const { id, reservationId, eventId } = message;
    const traceparent = traceparentOf(relayed) ?? message.traceparent;
    const body: PaymentMessage = { reservationId, eventId };
    return context.with(suppressTracing(relayed), () =>
      this.rabbit.publish(PAYMENT_QUEUE, Buffer.from(JSON.stringify(body)), {
        messageId: id,
        type: 'ReservationCreated',
        contentType: 'application/json',
        headers: traceparent === null ? {} : { traceparent },
      }),
    );
  }
}
