import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { metrics } from '@opentelemetry/api';
import { DomainError } from '@seat/core';
import type { Request, Response } from 'express';
import { PreconditionRequiredError } from './if-match';
import { ERROR_CODE, routeOf } from './route';
import { ValidationError } from './validation';

const apiErrors = metrics
  .getMeter('seat-reservation-api')
  .createCounter('api.errors', { description: 'Error responses, by error code and route.' });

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
  /** The `code` of the error body, when it is one of the contract's. */
  code?: string;
}

function failure(status: number, code: string, message: string): Failure {
  return { status, body: { code, message }, code };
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
    return failure(STATUS_OF_CODE[error.code] ?? 500, error.code, error.message);
  }
  const status = statusOf(error);
  if (status === 404) return failure(404, 'NOT_FOUND', 'Rota inexistente');
  if (status === 400 || status === 413 || status === 415) {
    return failure(400, 'VALIDATION_ERROR', 'Corpo inválido');
  }
  // Responses that are not errors of the contract's own shape, such as the health check's 503.
  // They carry no code, so they are not counted in `api.errors`: health checks stay out of the
  // telemetry, and a failing readiness is the probe's to report.
  if (error instanceof HttpException) return { status, body: error.getResponse() } as Failure;
  return undefined;
}

/** The single place where errors become HTTP responses, always `{code, message}`. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const failure = translate(error) ?? this.unexpected(error);
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    if (failure.code) {
      response.locals[ERROR_CODE] = failure.code;
      apiErrors.add(1, { code: failure.code, 'http.route': routeOf(http.getRequest<Request>()) });
    }
    response.status(failure.status).json(failure.body);
  }

  private unexpected(error: unknown): Failure {
    this.logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return failure(500, 'INTERNAL_ERROR', 'Erro interno');
  }
}
