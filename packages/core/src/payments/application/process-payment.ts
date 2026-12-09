import type { SeatRepository } from '../../events/ports/seat-repository';
import type { Clock } from '../../shared/clock';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { ReservationRepository } from '../../reservations/ports/reservation-repository';
import type { Resolution } from '../../reservations/domain/resolution';
import { RETRIES_EXHAUSTED } from '../../reservations/domain/resolution';
import { resolutionOf } from '../domain/payment';
import type { PaymentGateway } from '../ports/payment-gateway';

/**
 * What became of the reservation: `IGNORED` when it was not PENDING or someone else got there
 * first; `TRANSIENT_FAILURE` when the gateway could not answer (or failed unexpectedly) and nothing
 * changed. Storage errors are not that: they propagate.
 */
export type PaymentResult = 'CONFIRMED' | 'CANCELLED' | 'IGNORED' | 'TRANSIENT_FAILURE';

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
    const { reservations, gateway } = this.deps;
    const reservation = await reservations.findById(reservationId);
    if (reservation?.status !== 'PENDING') return 'IGNORED';

    const outcome = await gateway.charge(reservationId).catch(() => null);
    if (outcome === null) return 'TRANSIENT_FAILURE';
    return this.settle(reservationId, resolutionOf(outcome));
  }

  /** Gives up after the last retry: cancels a still PENDING reservation and frees its seats. */
  async giveUp(reservationId: string): Promise<PaymentResult> {
    return this.settle(reservationId, RETRIES_EXHAUSTED);
  }

  private settle(reservationId: string, resolution: Resolution): Promise<PaymentResult> {
    const { unitOfWork, reservations, seats, clock } = this.deps;
    return unitOfWork.run(async () => {
      if (!(await reservations.resolve(reservationId, resolution, clock.now()))) return 'IGNORED';
      if (resolution.status === 'CONFIRMED') await seats.sell(reservationId);
      else await seats.release(reservationId);
      return resolution.status;
    });
  }
}
