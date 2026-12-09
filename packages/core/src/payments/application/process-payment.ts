import type { Clock } from '../../shared/clock';
import type { SeatRepository } from '../../events/ports/seat-repository';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { ReservationRepository } from '../../reservations/ports/reservation-repository';
import { settleReservation } from '../../reservations/application/settle-reservation';
import { RETRIES_EXHAUSTED, type Resolution } from '../../reservations/domain/resolution';
import { resolutionOf } from '../domain/payment';
import type { PaymentGateway } from '../ports/payment-gateway';

/**
 * What became of the reservation: `IGNORED` when it was not PENDING or someone else got there
 * first; `APPROVAL_DISCARDED` when the gateway approved but the reservation had ended meanwhile
 * (a real gateway would need a refund). A repeated approval of a reservation already CONFIRMED is
 * plain `IGNORED`; `TRANSIENT_FAILURE` when the gateway could not answer (or failed unexpectedly) and nothing
 * changed. Storage errors are not that: they propagate.
 */
export type PaymentResult =
  'CONFIRMED' | 'CANCELLED' | 'IGNORED' | 'APPROVAL_DISCARDED' | 'TRANSIENT_FAILURE';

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
    const result = await this.settle(reservationId, resolutionOf(outcome));
    if (result !== 'IGNORED' || outcome !== 'APPROVED') return result;
    // Only an approval that lost to a cancellation is discarded; a repeated one is just ignored.
    return (await reservations.findById(reservationId))?.status === 'CANCELLED'
      ? 'APPROVAL_DISCARDED'
      : result;
  }

  /** Gives up after the last retry: cancels a still PENDING reservation and frees its seats. */
  async giveUp(reservationId: string): Promise<PaymentResult> {
    return this.settle(reservationId, RETRIES_EXHAUSTED);
  }

  private settle(reservationId: string, resolution: Resolution): Promise<PaymentResult> {
    return settleReservation(this.deps, reservationId, resolution);
  }
}
