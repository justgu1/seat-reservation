import type { LoggerService } from '@nestjs/common';

type Level = 'error' | 'warn' | 'info';

/** One JSON object per line on stdout, for Loki. `trace_id` and `span_id` come with OpenTelemetry. */
export class JsonLogger implements LoggerService {
  log(message: unknown, context?: string): void {
    this.write('info', message, context);
  }

  warn(message: unknown, context?: string): void {
    this.write('warn', message, context);
  }

  error(message: unknown, ...rest: unknown[]): void {
    const context = typeof rest.at(-1) === 'string' ? (rest.at(-1) as string) : undefined;
    this.write('error', message, context);
  }

  private write(level: Level, message: unknown, context?: string): void {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    process.stdout.write(
      `${JSON.stringify({ time: new Date().toISOString(), level, context, message: text })}\n`,
    );
  }
}
