import type { SeatRepository } from '../../events/ports/seat-repository';
import type { Clock } from '../../shared/clock';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { Resolution } from '../domain/resolution';
import type { ReservationRepository } from '../ports/reservation-repository';

export interface SettleDeps {
  unitOfWork: UnitOfWork;
  reservations: ReservationRepository;
  seats: SeatRepository;
  clock: Clock;
}

/**
 * The one way a PENDING reservation ends, whoever asks (payment, retries, expiration): in one
 * transaction, only if it is still PENDING, with its seats sold or released. `IGNORED` when
 * someone else got there first.
 */
export function settleReservation(
  { unitOfWork, reservations, seats, clock }: SettleDeps,
  reservationId: string,
  resolution: Resolution,
): Promise<Resolution['status'] | 'IGNORED'> {
  return unitOfWork.run(async () => {
    if (!(await reservations.resolve(reservationId, resolution, clock.now()))) return 'IGNORED';
    if (resolution.status === 'CONFIRMED') await seats.sell(reservationId);
    else await seats.release(reservationId);
    return resolution.status;
  });
}
