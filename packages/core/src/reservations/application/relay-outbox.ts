import type { Clock } from '../../shared/clock';
import type { MessagePublisher } from '../ports/message-publisher';
import type { OutboxRepository } from '../ports/outbox-repository';

/** What one step did: `EMPTY` and `FAILED` tell the caller to wait before the next one. */
export type RelayStep = 'PUBLISHED' | 'EMPTY' | 'FAILED';

export interface RelayOutboxDeps {
  outbox: OutboxRepository;
  publisher: MessagePublisher;
  clock: Clock;
  leaseMs: number;
}

export class RelayOutbox {
  constructor(private readonly deps: RelayOutboxDeps) {}

  /**
   * Delivery is at-least-once: a crash between the confirm and the mark leaves the lease to run
   * out, and the message goes out again. The consumer acts only on a PENDING reservation.
   */
  async step(): Promise<RelayStep> {
    const { outbox, publisher, clock, leaseMs } = this.deps;
    const message = await outbox.claimNext(clock.now(), leaseMs);
    if (!message) return 'EMPTY';
    try {
      await publisher.publish(message);
    } catch {
      await outbox.release(message.id);
      return 'FAILED';
    }
    await outbox.markPublished(message.id, clock.now());
    return 'PUBLISHED';
  }
}
