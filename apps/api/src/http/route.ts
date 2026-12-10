import type { Request, Response } from 'express';

/** Where the error filter leaves the code of the error, for the line of the request. */
export const ERROR_CODE = 'errorCode';

/** Where the controllers leave what the request is about, for the same line. */
export const SUBJECT = 'subject';

export interface Subject {
  eventId?: string;
  reservationId?: string;
}

// Only what has the shape of an id: the rest of a URL is whatever the client typed.
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Adds to what is already known of the request, so a refusal still says which Event it was. */
export function identify(response: Response, subject: Subject): void {
  const known = (response.locals[SUBJECT] ?? {}) as Subject;
  const ids = Object.entries(subject).filter(([, id]) => ID.test(String(id)));
  response.locals[SUBJECT] = { ...known, ...(Object.fromEntries(ids) as Subject) };
}

/** The route template, never the URL: a low-cardinality value that carries no ids. */
export function routeOf(request: Request): string {
  const template = (request.route as { path?: unknown } | undefined)?.path;
  return typeof template === 'string' ? request.baseUrl + template : 'unmatched';
}
