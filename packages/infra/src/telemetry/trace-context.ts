import { type Context, context, propagation, ROOT_CONTEXT } from '@opentelemetry/api';

/** The name of the tracer and the meter of what the application records by hand. */
export const SCOPE = 'seat-reservation';

/** The remote context a stored `traceparent` stands for; the root context when there is none. */
export function contextOf(traceparent: unknown): Context {
  if (typeof traceparent !== 'string') return ROOT_CONTEXT;
  return propagation.extract(ROOT_CONTEXT, { traceparent });
}

/** The `traceparent` of the span running now; `null` with no telemetry. */
export function activeTraceparent(): string | null {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ?? null;
}
