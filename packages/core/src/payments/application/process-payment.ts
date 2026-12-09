import type { SeatRepository } from '../../events/ports/seat-repository';
import type { Clock } from '../../shared/clock';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { ReservationRepository } from '../../reservations/ports/reservation-repository';
import { resolutionOf } from '../domain/payment';
import type { PaymentGateway } from '../ports/payment-gateway';

/** What became of the reservation: `IGNORED` when it was not PENDING or someone else got there first. */
export type PaymentResult = 'CONFIRMED' | 'CANCELLED' | 'IGNORED';

export interface ProcessPaymentDeps {
  unitOfWork: UnitOfWork;
  reservations: ReservationRepository;
  seats: SeatRepository;
  gateway: PaymentGateway;
  clock: Clock;
}

export class ProcessPayment {
  constructor(private readonly deps: ProcessPaymentDeps) {}

  /**
   * Safe to run again and in parallel for the same reservation: nothing locks before the gateway
   * (it may be called twice), and the conditional transition from PENDING lets one result win.
   */
  async execute(reservationId: string): Promise<PaymentResult> {
    const { unitOfWork, reservations, seats, gateway, clock } = this.deps;
    const reservation = await reservations.findById(reservationId);
    if (reservation?.status !== 'PENDING') return 'IGNORED';

    const resolution = resolutionOf(await gateway.charge(reservationId));
    return unitOfWork.run(async () => {
      if (!(await reservations.resolve(reservationId, resolution, clock.now()))) return 'IGNORED';
      if (resolution.status === 'CONFIRMED') await seats.sell(reservationId);
      else await seats.release(reservationId);
      return resolution.status;
    });
  }
}
