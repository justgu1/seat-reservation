import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODE, routeOf } from '../http/route';
import { logger } from './logger';

// The same paths the instrumentation leaves out of spans and metrics.
const HEALTH = /^\/health(\/|$)/;

/**
 * One line per request, once the response is out: method, route template, status, error code,
 * duration. Never the body, the headers or the URL. Health checks make no line. 5xx is an error;
 * a 4xx is part of the contract and stays at info.
 */
export function requestLog(request: Request, response: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  response.on('finish', () => {
    if (HEALTH.test(request.path)) return;
    const status = response.statusCode;
    logger[status >= 500 ? 'error' : 'info'](
      {
        method: request.method,
        route: routeOf(request),
        status,
        code: response.locals[ERROR_CODE] as string | undefined,
        durationMs: Number(process.hrtime.bigint() - start) / 1e6,
      },
      'request',
    );
  });
  next();
}
