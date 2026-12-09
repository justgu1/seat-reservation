export type DomainErrorCode = 'NOT_FOUND' | 'VERSION_MISMATCH';

/** A domain error carries only a code; the HTTP adapter decides what it means on the wire. */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
