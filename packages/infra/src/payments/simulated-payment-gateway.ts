import { setTimeout as sleep } from 'node:timers/promises';
import type { GatewayCharges } from '../mongo/payments/gateway-charges';
import {
  GatewayStorageError,
  type PaymentGateway,
  type PaymentOutcome,
  TransientPaymentError,
} from '@seat/core';

export interface SimulatedGatewaySettings {
  minLatencyMs: number;
  maxLatencyMs: number;
  /** Chance, from 0 to 1, of a Payment decline. */
  declineRate: number;
  /** Chance, from 0 to 1, of a Transient payment failure (decided before the decline). */
  transientErrorRate: number;
}

/** The charges are kept in our database: its failures are not answers of the provider. */
function ours<T>(read: Promise<T>): Promise<T> {
  return read.catch((error: unknown) => {
    throw new GatewayStorageError(error);
  });
}

/** Answers after a random delay, failing or approving or declining by chance. `random` returns [0, 1). */
// The charges live outside the process, as at a real provider: any replica gets the same answer.
export class SimulatedPaymentGateway implements PaymentGateway {
  constructor(
    private readonly settings: SimulatedGatewaySettings,
    private readonly charges: GatewayCharges,
    private readonly random: () => number = Math.random,
  ) {}

  /**
   * As a real provider: the charge is decided and kept when the request arrives, and the answer
   * takes its time. A caller that dies waiting finds the same answer when it asks again. A
   * Transient payment failure keeps nothing, so the next attempt may succeed.
   */
  async charge(reservationId: string): Promise<PaymentOutcome> {
    const { minLatencyMs, maxLatencyMs, transientErrorRate } = this.settings;
    const latency = minLatencyMs + this.random() * (maxLatencyMs - minLatencyMs);
    let outcome = await this.find(reservationId);
    if (outcome === null) {
      if (this.random() < transientErrorRate) {
        await sleep(latency);
        throw new TransientPaymentError();
      }
      outcome = await ours(this.charges.keep(reservationId, this.decide()));
    }
    await sleep(latency);
    return outcome;
  }

  find(reservationId: string): Promise<PaymentOutcome | null> {
    return ours(this.charges.find(reservationId));
  }

  private decide(): PaymentOutcome {
    return this.random() < this.settings.declineRate ? 'DECLINED' : 'APPROVED';
  }
}
