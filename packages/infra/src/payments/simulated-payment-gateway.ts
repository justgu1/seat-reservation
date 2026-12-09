import { setTimeout as sleep } from 'node:timers/promises';
import type { PaymentGateway, PaymentOutcome } from '@seat/core';

export interface SimulatedGatewaySettings {
  minLatencyMs: number;
  maxLatencyMs: number;
  /** Chance, from 0 to 1, of a Payment decline. */
  declineRate: number;
}

/** Answers after a random delay, approving or declining by chance. `random` returns [0, 1). */
export class SimulatedPaymentGateway implements PaymentGateway {
  constructor(
    private readonly settings: SimulatedGatewaySettings,
    private readonly random: () => number = Math.random,
  ) {}

  async charge(): Promise<PaymentOutcome> {
    const { minLatencyMs, maxLatencyMs, declineRate } = this.settings;
    await sleep(minLatencyMs + this.random() * (maxLatencyMs - minLatencyMs));
    return this.random() < declineRate ? 'DECLINED' : 'APPROVED';
  }
}
