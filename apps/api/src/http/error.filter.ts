import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { DomainError } from '@seat/core';
import type { Response } from 'express';
import { PreconditionRequiredError } from './if-match';
import { ValidationError } from './validation';

const STATUS_OF_CODE: Record<string, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  SEAT_UNAVAILABLE: 409,
  IDEMPOTENCY_KEY_IN_PROGRESS: 409,
  VERSION_MISMATCH: 412,
  IDEMPOTENCY_KEY_REUSED: 422,
  PRECONDITION_REQUIRED: 428,
};

interface Failure {
  status: number;
  body: unknown;
}

/** Errors of the HTTP stack itself (malformed JSON, unknown route) that carry a status. */
function statusOf(error: unknown): number | undefined {
  if (error instanceof HttpException) return error.getStatus();
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

function translate(error: unknown): Failure | undefined {
  if (
    error instanceof DomainError ||
    error instanceof ValidationError ||
    error instanceof PreconditionRequiredError
  ) {
    return {
      status: STATUS_OF_CODE[error.code] ?? 500,
      body: { code: error.code, message: error.message },
    };
  }
  const status = statusOf(error);
  if (status === 404) return { status, body: { code: 'NOT_FOUND', message: 'Rota inexistente' } };
  if (status === 400 || status === 413 || status === 415) {
    return { status: 400, body: { code: 'VALIDATION_ERROR', message: 'Corpo inválido' } };
  }
  // Responses that are not errors of the contract's own shape, such as the health check's 503.
  if (error instanceof HttpException) return { status, body: error.getResponse() } as Failure;
  return undefined;
}

/** The single place where errors become HTTP responses, always `{code, message}`. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const failure = translate(error) ?? this.unexpected(error);
    host.switchToHttp().getResponse<Response>().status(failure.status).json(failure.body);
  }

  private unexpected(error: unknown): Failure {
    this.logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { status: 500, body: { code: 'INTERNAL_ERROR', message: 'Erro interno' } };
  }
}
