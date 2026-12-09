import { trace } from '@opentelemetry/api';
import { contextOf, TRACER } from '../telemetry/trace-context';

/** Header with the instant, in epoch milliseconds, a message was published. */
export const PUBLISHED_AT_HEADER = 'x-published-at';

/**
 * The span of the time a message spent on the queues, the delay of a retry included. A child of
 * the publishing, as the consumption is, whose trace context the message carries.
 */
export function traceQueueWait(headers: Record<string, unknown>): void {
  const publishedAt = headers[PUBLISHED_AT_HEADER];
  if (typeof publishedAt !== 'number') return;
  const options = { startTime: publishedAt };
  trace.getTracer(TRACER).startSpan('queue wait', options, contextOf(headers.traceparent)).end();
}
