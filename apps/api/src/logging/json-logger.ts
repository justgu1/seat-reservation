import type { LoggerService } from '@nestjs/common';
import { logger } from './logger';

/** Nest's own logs (and the ones of `Logger`) through the same pino logger as the rest. */
export class JsonLogger implements LoggerService {
  log(message: unknown, context?: string): void {
    logger.info({ context }, this.text(message));
  }

  warn(message: unknown, context?: string): void {
    logger.warn({ context }, this.text(message));
  }

  error(message: unknown, ...rest: unknown[]): void {
    // Nest's order is (message, stack?, context?): a lone string is the context.
    const context = typeof rest.at(-1) === 'string' ? (rest.at(-1) as string) : undefined;
    const stack = rest.length > 1 && typeof rest[0] === 'string' ? rest[0] : undefined;
    logger.error({ context, stack }, this.text(message));
  }

  private text(message: unknown): string {
    return typeof message === 'string' ? message : JSON.stringify(message);
  }
}
