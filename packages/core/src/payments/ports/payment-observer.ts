/** What one call to the gateway ended in: `error` is a failure it was not expected to have. */
export type AttemptResult = 'approved' | 'declined' | 'transient_failure' | 'error';

/** Told of what the gateway answered, for the operator. Must not throw. */
export interface PaymentObserver {
  attempted(result: AttemptResult): void;
  /** An approval of a reservation that had already been cancelled. */
  approvalDiscarded(reservationId: string): void;
}
