import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODE, routeOf, SUBJECT, type Subject } from '../http/route';
import { logger } from './logger';

// The same paths the instrumentation leaves out of spans and metrics.
const HEALTH = /^\/health(\/|$)/;

/**
 * One line per request, once the response is out: method, route template, status, error code,
 * duration, and the ids of the Event and the Reservation when there are any. Never the body, the
 * headers or the URL. Health checks make no line. 5xx is an error;
 * a 4xx is part of the contract and stays at info. A request cut off before its response ended
 * (the client left, the process stopped) also makes a line, with `aborted: true`, at warn and
 * without a status.
 */
export function requestLog(request: Request, response: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  // `close` follows `finish` on a normal end: the first one to arrive writes the line.
  let written = false;
  const write = () => {
    if (written || HEALTH.test(request.path)) return;
    written = true;
    // Without a finished response there is no status to report: the default 200 would be a lie.
    const aborted = !response.writableFinished;
    const status = response.statusCode;
    logger[aborted ? 'warn' : status >= 500 ? 'error' : 'info'](
      {
        method: request.method,
        route: routeOf(request),
        ...(aborted ? { aborted } : { status }),
        code: response.locals[ERROR_CODE] as string | undefined,
        durationMs: Number(process.hrtime.bigint() - start) / 1e6,
        ...(response.locals[SUBJECT] as Subject | undefined),
      },
      'request',
    );
  };
  response.on('finish', write);
  response.on('close', write);
  next();
}
