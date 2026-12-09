import { HOLD_EXPIRED } from '../domain/resolution';
import { type SettleDeps, settleReservation } from './settle-reservation';

/** How many reservations one sweep looks at: the rest waits for the next one. */
export const EXPIRATION_BATCH = 100;

/**
 * What one sweep found and expired: a full batch of which this worker expired some means there
 * may be more waiting; if others won them all, there is nothing to hurry for.
 */
export interface ExpirationStep {
  found: number;
  expired: number;
}

/**
 * Hold expiration: cancels the PENDING reservations whose hold ended and frees their seats. Runs
 * on every worker with no leader: the conditional transition lets one of them win each
 * reservation, and the others skip it.
 */
export class ExpireHolds {
  constructor(private readonly deps: SettleDeps) {}

  async step(): Promise<ExpirationStep> {
    const { reservations, clock } = this.deps;
    const ids = await reservations.findExpiredPending(clock.now(), EXPIRATION_BATCH);
    let expired = 0;
    let failure: Error | null = null;
    for (const id of ids) {
      // One failure must not hold back the rest of the batch; it is raised once all were tried.
      try {
        if ((await settleReservation(this.deps, id, HOLD_EXPIRED)) === 'CANCELLED') expired++;
      } catch (error) {
        failure ??= error instanceof Error ? error : new Error(String(error));
      }
    }
    if (failure !== null) throw failure;
    return { found: ids.length, expired };
  }
}
