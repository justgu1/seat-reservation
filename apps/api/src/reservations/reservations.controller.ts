import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { CreateReservation, GetReservation, type ReservationView } from '@seat/core';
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

@Controller()
export class ReservationsController {
  constructor(
    @Inject(CreateReservation) private readonly createReservation: CreateReservation,
    @Inject(GetReservation) private readonly getReservation: GetReservation,
  ) {}

  /** Checks in order: format (400, key and body), then the use case: 404, 400, 409. */
  @Post('events/:eventId/reservations')
  @HttpCode(201)
  async create(
    @Param('eventId') eventId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('traceparent') traceparent: string | undefined,
    @Body() body: unknown,
  ) {
    parse(idempotencyKeySchema, key);
    const { seatIds } = parse(reservationCreateSchema, body);
    return toBody(
      await this.createReservation.execute({ eventId, seatIds, traceparent: traceparent ?? null }),
    );
  }

  @Get('reservations/:id')
  async get(@Param('id') id: string) {
    return toBody(await this.getReservation.execute(id));
  }
}
