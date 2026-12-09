import { type Link, metrics, trace } from '@opentelemetry/api';
import type { AttemptResult, PaymentObserver, Reservation, ReservationObserver } from '@seat/core';
import type { Log } from '../log';
import { contextOf, SCOPE } from './trace-context';

/** Seconds: from an instant approval to a reservation that took every retry or expired. */
const CONFIRMATION_BUCKETS = [0.25, 0.5, 1, 2, 3, 5, 10, 15, 30, 60, 120];

/**
 * The business metrics and the line of each state change. No metric carries an id: those go in
 * the logs and the traces.
 */
class ReservationTelemetry implements ReservationObserver, PaymentObserver {
  private readonly meter = metrics.getMeter(SCOPE);
  private readonly createdCount = this.meter.createCounter('reservations.created');
  private readonly confirmedCount = this.meter.createCounter('reservations.confirmed');
  private readonly cancelledCount = this.meter.createCounter('reservations.cancelled');
  private readonly confirmationDuration = this.meter.createHistogram(
    'reservations.confirmation.duration',
    { unit: 's', advice: { explicitBucketBoundaries: CONFIRMATION_BUCKETS } },
  );
  private readonly replays = this.meter.createCounter('reservations.idempotent_replays');
  private readonly attempts = this.meter.createCounter('payment.attempts');
  private readonly discarded = this.meter.createCounter('payment.approvals.discarded');

  constructor(private readonly log: Log) {}

  created(reservation: Reservation): void {
    this.createdCount.add(1);
    this.line(reservation, 0);
  }

  replayed(): void {
    this.replays.add(1);
  }

  attempted(result: AttemptResult): void {
    this.attempts.add(1, { result });
  }

  approvalDiscarded(): void {
    this.discarded.add(1);
  }

  settled(reservation: Reservation, attempts: number | null): void {
    if (reservation.cancellationReason === 'HOLD_EXPIRED') {
      this.expired(reservation);
      return;
    }
    this.record(reservation, attempts);
  }

  /**
   * A sweep is not born of a request, so each expiration is a trace of its own, linked to the
   * one that made the reservation (ADR 0012).
   */
  private expired(reservation: Reservation): void {
    const original = trace.getSpanContext(contextOf(reservation.traceparent));
    const links: Link[] = original ? [{ context: original }] : [];
    const options = { root: true, links, startTime: reservation.updatedAt };
    trace.getTracer(SCOPE).startActiveSpan('hold expiration', options, (span) => {
      this.record(reservation, null);
      span.end();
    });
  }

  private record(reservation: Reservation, attempts: number | null): void {
    const { status, cancellationReason: reason } = reservation;
    if (status === 'CONFIRMED') {
      this.confirmedCount.add(1);
      this.confirmationDuration.record(ageMs(reservation) / 1000);
    } else if (reason) this.cancelledCount.add(1, { reason });
    this.line(reservation, attempts);
  }

  private line(reservation: Reservation, attempts: number | null): void {
    const { id, eventId, status, cancellationReason } = reservation;
    this.log('info', 'reservation state changed', {
      reservationId: id,
      eventId,
      status,
      ...(cancellationReason ? { reason: cancellationReason } : {}),
      ...(attempts === null ? {} : { attempts }),
      ageMs: ageMs(reservation),
    });
  }
}

/** Time from the creation to the last change. */
function ageMs({ createdAt, updatedAt }: Reservation): number {
  return updatedAt.getTime() - createdAt.getTime();
}

/** Call after the telemetry started: instruments taken before it record nothing. */
export function reservationTelemetry(log: Log): ReservationObserver & PaymentObserver {
  return new ReservationTelemetry(log);
}
