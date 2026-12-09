import { z } from 'zod';

/** Request that does not match the contract: nothing was done. */
export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';
}

/** Strict: no coercion, no unknown fields. */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(z.prettifyError(result.error));
  return result.data;
}
