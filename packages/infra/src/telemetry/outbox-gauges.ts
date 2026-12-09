import { type BatchObservableResult, metrics } from '@opentelemetry/api';
import type { Clock } from '@seat/core';
import type { OutboxBacklog } from '../mongo/reservations/outbox-repository';
import { SCOPE } from './trace-context';

/**
 * How many messages wait to be published and for how long the oldest has. Read from the database
 * at each export, so every worker reports the same: aggregate with `max`. Returns how to stop.
 */
export function observeOutbox(outbox: OutboxBacklog, clock: Clock): () => void {
  const meter = metrics.getMeter(SCOPE);
  const pending = meter.createObservableGauge('outbox.pending');
  const age = meter.createObservableGauge('outbox.oldest_pending.age', { unit: 's' });
  const observe = async (result: BatchObservableResult) => {
    // With MongoDB away there is nothing to report: a gap, not a zero.
    const backlog = await outbox.backlog().catch(() => null);
    if (!backlog) return;
    const { count, oldest } = backlog;
    result.observe(pending, count);
    result.observe(age, oldest ? Math.max(0, clock.now().getTime() - oldest.getTime()) / 1000 : 0);
  };
  meter.addBatchObservableCallback(observe, [pending, age]);
  return () => {
    meter.removeBatchObservableCallback(observe, [pending, age]);
  };
}
