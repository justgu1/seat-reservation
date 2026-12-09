import type { PaymentOutcome } from '@seat/core';
import type { Db } from 'mongodb';
import { ScopedCollection } from '../scoped-collection';

/**
 * Where the simulated gateway keeps its charges. It stands for the database of the provider,
 * not for ours: nothing of the application reads it but the gateway.
 */
export interface GatewayCharges {
  find(reservationId: string): Promise<PaymentOutcome | null>;
  /** The answer kept for the reservation: this one, or the one that was already there. */
  keep(reservationId: string, outcome: PaymentOutcome): Promise<PaymentOutcome>;
}

interface ChargeDocument {
  /** The idempotency key: the reservation id. */
  _id: string;
  outcome: PaymentOutcome;
}

export class MongoGatewayCharges implements GatewayCharges {
  private readonly charges: ScopedCollection<ChargeDocument>;

  constructor(db: Db) {
    this.charges = ScopedCollection.open(db, 'gateway_charges');
  }

  async find(reservationId: string): Promise<PaymentOutcome | null> {
    return (await this.charges.findOne({ _id: reservationId }))?.outcome ?? null;
  }

  async keep(reservationId: string, outcome: PaymentOutcome): Promise<PaymentOutcome> {
    const kept = await this.charges.findOrInsert(
      { _id: reservationId },
      { _id: reservationId, outcome },
    );
    return kept.outcome;
  }
}
