import type { Request } from 'express';

/** Where the error filter leaves the code of the error, for the line of the request. */
export const ERROR_CODE = 'errorCode';

/** The route template, never the URL: a low-cardinality value that carries no ids. */
export function routeOf(request: Request): string {
  const template = (request.route as { path?: unknown } | undefined)?.path;
  return typeof template === 'string' ? request.baseUrl + template : 'unmatched';
}
