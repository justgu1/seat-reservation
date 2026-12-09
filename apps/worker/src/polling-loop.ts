import { setTimeout as sleep } from 'node:timers/promises';
import type { Log } from '@seat/infra';

/**
 * Runs a job on every replica: `step` answers whether there may be more to do, and the loop
 * keeps going without pause while so; otherwise, and on any error, it waits `intervalMs`.
 */
export class PollingLoop {
  private readonly abort = new AbortController();
  private running: Promise<void> | null = null;

  constructor(
    private readonly name: string,
    private readonly step: () => Promise<boolean>,
    private readonly intervalMs: number,
    private readonly log: Log,
  ) {}

  start(): void {
    this.running = this.run();
  }

  /** Lets the step being run finish. */
  async stop(): Promise<void> {
    this.abort.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    while (!this.abort.signal.aborted) {
      const more = await this.step().catch((error: unknown) => {
        this.log('error', `${this.name} failed`, { error: String(error) });
        return false;
      });
      if (more) continue;
      await sleep(this.intervalMs, undefined, { signal: this.abort.signal }).catch(() => undefined);
    }
  }
}
