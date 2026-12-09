import type { ReservationCreated } from '../domain/reservation';

export interface OutboxRepository {
  /** Must run inside `UnitOfWork.run`, so the message exists only if the reservation does. */
  add(message: ReservationCreated): Promise<void>;
}
