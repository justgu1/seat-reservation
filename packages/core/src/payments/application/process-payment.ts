import type { Clock } from '../../shared/clock';
import type { SeatRepository } from '../../events/ports/seat-repository';
import type { UnitOfWork } from '../../shared/unit-of-work';
import type { Reservation } from '../../reservations/domain/reservation';
import type { ReservationObserver } from '../../reservations/ports/reservation-observer';
import type { ReservationRepository } from '../../reservations/ports/reservation-repository';
import { settleReservation } from '../../reservations/application/settle-reservation';
import { RETRIES_EXHAUSTED, type Resolution } from '../../reservations/domain/resolution';
import {
  GatewayStorageError,
  type PaymentOutcome,
  resolutionOf,
  TransientPaymentError,
} from '../domain/payment';
import type { PaymentGateway } from '../ports/payment-gateway';
import type { PaymentObserver } from '../ports/payment-observer';

/**
 * What became of the reservation: `IGNORED` when it was not PENDING or someone else got there
 * first; `RETRIES_EXHAUSTED` when it was already cancelled for that reason (a repeated delivery
 * of a message that had given up); `TRANSIENT_FAILURE` when the gateway could not answer (or
 * failed unexpectedly) and nothing changed. Storage errors are not that: they propagate.
 */
export type PaymentResult =
  'CONFIRMED' | 'CANCELLED' | 'IGNORED' | 'RETRIES_EXHAUSTED' | 'TRANSIENT_FAILURE';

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

export class ProcessPayment {
  constructor(private readonly deps: ProcessPaymentDeps) {}

  /**
   * Safe to run again and in parallel for the same reservation: nothing locks before the gateway
   * (it may be asked twice, and charges once), and the conditional transition from PENDING lets
   * one result win.
   */
  async execute(reservationId: string): Promise<PaymentResult> {
    const { reservations } = this.deps;
    if (!(await reservations.startPaymentAttempt(reservationId))) {
      return this.alreadyEnded(reservationId);
    }
    const outcome = await this.charge(reservationId);
    if (outcome === null) return 'TRANSIENT_FAILURE';
    const result = await this.settle(reservationId, resolutionOf(outcome));
    // An approval that came too late; one of a reservation already CONFIRMED is only ignored.
    if (result === 'IGNORED' && outcome === 'APPROVED') await this.discardApproval(reservationId);
    return result;
  }

  /** Gives up after the last retry: cancels a still PENDING reservation and frees its seats. */
  async giveUp(reservationId: string): Promise<PaymentResult> {
    const result = await this.settle(reservationId, RETRIES_EXHAUSTED);
    // The gateway may have approved and its answer never arrived. Whether it was cancelled here
    // or by an expiration meanwhile, no other delivery will come to look.
    await this.lookForApproval(await this.deps.reservations.findById(reservationId));
    return result;
  }

  /**
   * A delivery for a reservation that is over: after an expiration, or the death of the worker
   * that was charging, the gateway may hold an approval nobody recorded.
   */
  private async alreadyEnded(reservationId: string): Promise<PaymentResult> {
    const reservation = await this.deps.reservations.findById(reservationId);
    if (!reservation) return 'IGNORED';
    await this.lookForApproval(reservation);
    return reservation.cancellationReason === 'RETRIES_EXHAUSTED' ? 'RETRIES_EXHAUSTED' : 'IGNORED';
  }

  private async lookForApproval(reservation: Reservation | null): Promise<void> {
    if (!reservation || !mayHoldApproval(reservation)) return;
    if ((await this.deps.gateway.find(reservation.id)) !== 'APPROVED') return;
    await this.discardApproval(reservation.id);
  }

  /** Recorded on a cancelled reservation only, and once: only then is it told. */
  private async discardApproval(reservationId: string): Promise<void> {
    const { reservations, clock, observer } = this.deps;
    if (await reservations.markApprovalDiscarded(reservationId, clock.now())) {
      observer.approvalDiscarded(reservationId);
    }
  }

  /** `null` when the gateway gave no final answer. */
  private async charge(reservationId: string): Promise<PaymentOutcome | null> {
    const { gateway, observer, onGatewayError } = this.deps;
    try {
      const outcome = await gateway.charge(reservationId);
      observer.attempted(outcome === 'APPROVED' ? 'approved' : 'declined');
      return outcome;
    } catch (error) {
      if (error instanceof GatewayStorageError) throw error;
      observer.attempted(error instanceof TransientPaymentError ? 'transient_failure' : 'error');
      onGatewayError?.(error);
      return null;
    }
  }

  private settle(reservationId: string, resolution: Resolution): Promise<PaymentResult> {
    return settleReservation(this.deps, reservationId, resolution);
  }
}

/** Charged at least once and cancelled, but not by a decline. */
function mayHoldApproval({ status, cancellationReason, paymentAttempts }: Reservation): boolean {
  return status === 'CANCELLED' && cancellationReason !== 'PAYMENT_DECLINED' && paymentAttempts > 0;
}
