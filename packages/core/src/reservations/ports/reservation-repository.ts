import type { Reservation } from '../domain/reservation';
import type { Resolution } from '../domain/resolution';

export interface ReservationRepository {
  /** Must run inside `UnitOfWork.run`. */
  insert(reservation: Reservation): Promise<void>;
  /** `null` for an unknown id and for one that cannot be an id. */
  findById(id: string): Promise<Reservation | null>;
  /**
   * Moves the reservation out of PENDING, only if it is still PENDING: `false` when it already
   * ended. Inside `UnitOfWork.run`.
   */
  resolve(id: string, resolution: Resolution, at: Date): Promise<boolean>;
}
