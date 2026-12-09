import type { MessagePublisher, ReservationCreated } from '@seat/core';
import { PAYMENT_QUEUE } from './payment-topology';
import type { RabbitMq } from './rabbitmq';

/** What the worker reads from the `payment` queue. */
export interface PaymentMessage {
  reservationId: string;
  eventId: string;
}

/** Publishes `ReservationCreated` to the `payment` queue, with the trace context in a header. */
export class RabbitMessagePublisher implements MessagePublisher {
  constructor(private readonly rabbit: RabbitMq) {}

  publish({ id, reservationId, eventId, traceparent }: ReservationCreated): Promise<void> {
    const body: PaymentMessage = { reservationId, eventId };
    return this.rabbit.publish(PAYMENT_QUEUE, Buffer.from(JSON.stringify(body)), {
      messageId: id,
      type: 'ReservationCreated',
      contentType: 'application/json',
      headers: traceparent === null ? {} : { traceparent },
    });
  }
}
