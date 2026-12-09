import {
  DomainError,
  type IdempotencyKey,
  type IdempotencyKeyRepository,
  IdempotencyKeyTaken,
} from '@seat/core';
import { type Db, MongoServerError, type UUID } from 'mongodb';
import { toUuid } from '../ids';
import { ScopedCollection } from '../scoped-collection';

interface IdempotencyKeyDocument {
  /** The key itself. */
  _id: string;
  fingerprint: string;
  reservationId: UUID;
  createdAt: Date;
}

const DUPLICATE_KEY = 11000;
const WRITE_CONFLICT = 112;

export class MongoIdempotencyKeyRepository implements IdempotencyKeyRepository {
  private readonly keys: ScopedCollection<IdempotencyKeyDocument>;

  constructor(db: Db) {
    this.keys = ScopedCollection.open(db, 'idempotency_keys');
  }

  /**
   * An insert of a key that is committed fails as a duplicate; one that another transaction has
   * written and not yet committed fails as a write conflict. Neither is retried: the first means
   * a resend, the second a simultaneous one.
   */
  async insert({ key, reservationId, ...rest }: IdempotencyKey): Promise<void> {
    try {
      await this.keys.insertOne({ _id: key, reservationId: toUuid(reservationId), ...rest });
    } catch (error) {
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
        throw new IdempotencyKeyTaken(key);
      }
      if (error instanceof MongoServerError && error.code === WRITE_CONFLICT) {
        throw new DomainError('IDEMPOTENCY_KEY_IN_PROGRESS', 'Requisição em processamento');
      }
      throw error;
    }
  }

  async find(key: string): Promise<IdempotencyKey | null> {
    const doc = await this.keys.findOne({ _id: key });
    if (!doc) return null;
    const { _id, reservationId, ...rest } = doc;
    return { key: _id, reservationId: reservationId.toHexString(), ...rest };
  }
}
