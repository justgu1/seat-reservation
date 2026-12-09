import type { IdempotencyKey } from '../domain/idempotency-key';

/** The key is already committed: another request created a reservation with it. */
export class IdempotencyKeyTaken extends Error {
  constructor(readonly key: string) {
    super('Idempotency Key already used');
    this.name = 'IdempotencyKeyTaken';
  }
}

export interface IdempotencyKeyRepository {
  /**
   * The first write of the reservation transaction, so a concurrent resend collides here and not
   * on the seats. Inside `UnitOfWork.run`. Throws `IdempotencyKeyTaken` when the key is committed
   * and `DomainError('IDEMPOTENCY_KEY_IN_PROGRESS')` when another transaction is writing it now.
   * Either way the transaction is over: the caller leaves it by throwing.
   */
  insert(entry: IdempotencyKey): Promise<void>;
  /** The committed key, or `null`: never consumed, rolled back or expired. */
  find(key: string): Promise<IdempotencyKey | null>;
}
