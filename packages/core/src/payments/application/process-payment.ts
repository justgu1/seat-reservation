import type { Clock } from '../../shared/clock';
import type { SeatRepository } from '../../events/ports/seat-repository';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { Reservation } from '../../reservations/domain/reservation';
import type { ReservationRepository } from '../../reservations/ports/reservation-repository';
import { settleReservation } from '../../reservations/application/settle-reservation';
import { RETRIES_EXHAUSTED, type Resolution } from '../../reservations/domain/resolution';
import { type PaymentOutcome, resolutionOf, TransientPaymentError } from '../domain/payment';
import type { PaymentGateway } from '../ports/payment-gateway';
import type { PaymentObserver } from '../ports/payment-observer';
import type { ReservationObserver } from '../../reservations/ports/reservation-observer';

/**
 * What became of the reservation: `IGNORED` when it was not PENDING or someone else got there
 * first; `APPROVAL_DISCARDED` when the gateway approved but the reservation had ended meanwhile
 * (a real gateway would need a refund). A repeated approval of a reservation already CONFIRMED is
 * plain `IGNORED`; `RETRIES_EXHAUSTED` when the reservation was already cancelled for that reason
 * (a repeated delivery of a message that had given up); `TRANSIENT_FAILURE` when the gateway could not answer (or failed unexpectedly) and nothing
 * changed. Storage errors are not that: they propagate.
 */
export type PaymentResult =
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'IGNORED'
  | 'APPROVAL_DISCARDED'
  | 'RETRIES_EXHAUSTED'
  | 'TRANSIENT_FAILURE';

export interface ProcessPaymentDeps {
  unitOfWork: UnitOfWork;
  reservations: ReservationRepository;
  seats: SeatRepository;
  gateway: PaymentGateway;
  clock: Clock;
  observer: PaymentObserver & Pick<ReservationObserver, 'settled'>;
  /** Told of every gateway failure, whatever its kind: all of them end in a retry. */
  onGatewayError?: (error: unknown) => void;
}

function alreadyEnded(reservation: Reservation | null): PaymentResult {
  return reservation?.cancellationReason === 'RETRIES_EXHAUSTED' ? 'RETRIES_EXHAUSTED' : 'IGNORED';
}

export class ProcessPayment {
  constructor(private readonly deps: ProcessPaymentDeps) {}

  /**
   * Safe to run again and in parallel for the same reservation: nothing locks before the gateway
   * (it may be called twice), and the conditional transition from PENDING lets one result win.
   */
  async execute(reservationId: string, attempt = 1): Promise<PaymentResult> {
    const { reservations } = this.deps;
    const reservation = await reservations.findById(reservationId);
    if (reservation?.status !== 'PENDING') return alreadyEnded(reservation);

    const outcome = await this.charge(reservationId);
    if (outcome === null) return 'TRANSIENT_FAILURE';
    const result = await this.settle(reservationId, resolutionOf(outcome), attempt);
    if (result !== 'IGNORED' || outcome !== 'APPROVED') return result;
    // Only an approval that lost to a cancellation is discarded; a repeated one is just ignored.
    if ((await reservations.findById(reservationId))?.status !== 'CANCELLED') return result;
    this.deps.observer.approvalDiscarded();
    return 'APPROVAL_DISCARDED';
  }

  /** `null` when the gateway gave no final answer. */
  private async charge(reservationId: string): Promise<PaymentOutcome | null> {
    const { gateway, observer, onGatewayError } = this.deps;
    try {
      const outcome = await gateway.charge(reservationId);
      observer.attempted(outcome === 'APPROVED' ? 'approved' : 'declined');
      return outcome;
    } catch (error) {
      observer.attempted(error instanceof TransientPaymentError ? 'transient_failure' : 'error');
      onGatewayError?.(error);
      return null;
    }
  }

  /** Gives up after the last retry: cancels a still PENDING reservation and frees its seats. */
  async giveUp(reservationId: string, attempts: number): Promise<PaymentResult> {
    return this.settle(reservationId, RETRIES_EXHAUSTED, attempts);
  }

  private settle(
    reservationId: string,
    resolution: Resolution,
    attempts: number,
  ): Promise<PaymentResult> {
    return settleReservation(this.deps, reservationId, resolution, attempts);
  }
}
