import { ValidationError } from './validation';

/** The request carries no `If-Match`: the client would be editing blind. */
export class PreconditionRequiredError extends Error {
  readonly code = 'PRECONDITION_REQUIRED';
}

const STRONG_ETAG = /^"(0|[1-9]\d*)"$/;

/** The ETag of a version: the number between quotes, the inverse of `parseIfMatch`. */
export function etagOf(version: number): string {
  return `"${String(version)}"`;
}

/** `If-Match: "3"` is version 3. Absent is 428; anything else that is not `"n"` is 400. */
export function parseIfMatch(header: string | undefined): number {
  if (header === undefined) throw new PreconditionRequiredError('Header If-Match é obrigatório');
  const version = Number(STRONG_ETAG.exec(header)?.[1]);
  if (!Number.isSafeInteger(version)) {
    throw new ValidationError('If-Match deve ser o ETag lido, no formato "n"');
  }
  return version;
}
