import type { SeatRepository } from '../../events/ports/seat-repository';
import type { Clock } from '../../shared/clock';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { Resolution } from '../domain/resolution';
import type { ReservationObserver } from '../ports/reservation-observer';
import type { ReservationRepository } from '../ports/reservation-repository';

export interface SettleDeps {
  unitOfWork: UnitOfWork;
  reservations: ReservationRepository;
  seats: SeatRepository;
  clock: Clock;
  observer: Pick<ReservationObserver, 'settled'>;
}

/**
 * The one way a PENDING reservation ends, whoever asks (payment, retries, expiration): in one
 * transaction, only if it is still PENDING, with its seats sold or released. `IGNORED` when
 * someone else got there first. The observer is told after the commit; `attempts` is for it.
 */
export async function settleReservation(
  { unitOfWork, reservations, seats, clock, observer }: SettleDeps,
  reservationId: string,
  resolution: Resolution,
  attempts: number | null = null,
): Promise<Resolution['status'] | 'IGNORED'> {
  const settled = await unitOfWork.run(async () => {
    const reservation = await reservations.resolve(reservationId, resolution, clock.now());
    if (!reservation) return null;
    if (resolution.status === 'CONFIRMED') await seats.sell(reservationId);
    else await seats.release(reservationId);
    return reservation;
  });
  if (!settled) return 'IGNORED';
  observer.settled(settled, attempts);
  return resolution.status;
}
