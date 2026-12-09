import type { Reservation } from '../domain/reservation';

export interface ReservationRepository {
  /** Must run inside `UnitOfWork.run`. */
  insert(reservation: Reservation): Promise<void>;
  /** `null` for an unknown id and for one that cannot be an id. */
  findById(id: string): Promise<Reservation | null>;
}
