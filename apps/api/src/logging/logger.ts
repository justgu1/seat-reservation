import { hostname } from 'node:os';
import pino from 'pino';

/**
 * One JSON object per line on stdout, for Loki. The OpenTelemetry instrumentation adds `trace_id`
 * and `span_id` and also sends each line to the Collector. `replica` tells the API instances apart.
 */
export const logger = pino({
  base: { service: 'api', replica: hostname() },
  messageKey: 'message',
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
});
