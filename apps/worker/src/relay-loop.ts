import { setTimeout as sleep } from 'node:timers/promises';
import type { RelayOutbox } from '@seat/core';
import type { Log } from '@seat/infra';

/**
 * Runs the relay on every replica: keeps going without pause while there are messages, and
 * waits `intervalMs` when there are none, when the broker did not confirm, or on any error.
 */
export class RelayLoop {
  private readonly abort = new AbortController();
  private running: Promise<void> | null = null;

  constructor(
    private readonly relay: RelayOutbox,
    private readonly intervalMs: number,
    private readonly log: Log,
  ) {}

  start(): void {
    this.running = this.run();
  }

  /** Lets the message being relayed finish. */
  async stop(): Promise<void> {
    this.abort.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    while (!this.abort.signal.aborted) {
      const step = await this.relay.step().catch((error: unknown) => {
        this.log('error', 'outbox relay failed', { error: String(error) });
        return 'FAILED' as const;
      });
      if (step === 'PUBLISHED') continue;
      await sleep(this.intervalMs, undefined, { signal: this.abort.signal }).catch(() => undefined);
    }
  }
}
