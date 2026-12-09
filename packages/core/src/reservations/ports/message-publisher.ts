import type { ReservationCreated } from '../domain/reservation';

export interface MessagePublisher {
  /** Resolves only once the broker confirmed the message; rejects when it did not. */
  publish(message: ReservationCreated): Promise<void>;
}
