/** Proof that a request already created a reservation: its fingerprint and what it created. */
export interface IdempotencyKey {
  /** What the client sent in `Idempotency-Key`; global, not per event. */
  key: string;
  /** See `requestFingerprint`: tells a resend from a different request using the same key. */
  fingerprint: string;
  reservationId: string;
  createdAt: Date;
}
