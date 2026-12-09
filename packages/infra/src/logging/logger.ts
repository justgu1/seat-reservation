import { hostname } from 'node:os';
import pino, { type Logger } from 'pino';
import type { Log } from '../log';

/**
 * One JSON object per line on stdout. The OpenTelemetry instrumentation adds `trace_id` and
 * `span_id` and also sends each line to the Collector. `replica` tells the instances apart.
 */
export function createLogger(service: string): Logger {
  return pino({
    base: { service, replica: hostname() },
    messageKey: 'message',
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  });
}

export function logWith(logger: Logger): Log {
  return (level, message, fields = {}) => {
    logger[level](fields, message);
  };
}
