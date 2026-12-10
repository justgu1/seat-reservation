import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import { CreateReservation, GetReservation, type ReservationView } from '@seat/core';
import { activeTraceparent } from '@seat/infra';
import type { Response } from 'express';
import { identify } from '../http/route';
import { parse } from '../http/validation';
import { idempotencyKeySchema, reservationCreateSchema } from './reservation-schemas';

interface ReservationBody {
  id: string;
  eventId: string;
  seatIds: string[];
  status: ReservationView['status'];
  createdAt: string;
  updatedAt: string;
}

function toBody(view: ReservationView): ReservationBody {
  return {
    ...view,
    createdAt: view.createdAt.toISOString(),
    updatedAt: view.updatedAt.toISOString(),
  };
}

// Version 00 has exactly four fields; a later version may append more (W3C Trace Context).
const TRACEPARENT =
  /^(?<version>(?!ff)[0-9a-f]{2})-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}(?<extra>-.*)?$/;

/** Trace context is best-effort: a malformed header is dropped, never a reason to refuse. */
function validTraceparent(header: string | undefined): string | null {
  const groups = header === undefined ? undefined : TRACEPARENT.exec(header)?.groups;
  if (!groups) return null;
  return groups.version === '00' && groups.extra !== undefined ? null : (header ?? null);
}

@Controller()
export class ReservationsController {
  constructor(
    @Inject(CreateReservation) private readonly createReservation: CreateReservation,
    @Inject(GetReservation) private readonly getReservation: GetReservation,
  ) {}

  /** Checks in order: format (400, key and body), then the use case: key, 404, 400, 409. */
  @Post('events/:eventId/reservations')
  @HttpCode(201)
  async create(
    @Param('eventId') eventId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    identify(res, { eventId });
    const { traceparent } = headers;
    const idempotencyKey = parse(idempotencyKeySchema, headers['idempotency-key']);
    const { seatIds } = parse(reservationCreateSchema, body);
    const reservation = await this.createReservation.execute(
      // The span of this request, which already continues the caller's trace; with no
      // telemetry, what the caller sent.
      { eventId, seatIds, traceparent: activeTraceparent() ?? validTraceparent(traceparent) },
      idempotencyKey,
    );
    identify(res, { reservationId: reservation.id });
    return toBody(reservation);
  }

  @Get('reservations/:id')
  async get(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    identify(res, { reservationId: id });
    const reservation = await this.getReservation.execute(id);
    identify(res, { eventId: reservation.eventId });
    return toBody(reservation);
  }
}
