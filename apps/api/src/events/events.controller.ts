import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import {
  CreateEvent,
  type EventView,
  GetEvent,
  ListSeats,
  type SeatView,
  UpdateEvent,
} from '@seat/core';
import type { Response } from 'express';
import { etagOf, parseIfMatch } from '../http/if-match';
import { identify } from '../http/route';
import { parse } from '../http/validation';
import { eventCreateSchema, eventPatchSchema } from './event-schemas';

interface EventBody {
  id: string;
  name: string;
  startsAt: string;
  version: number;
  seats: EventView['seats'];
}

function toBody(view: EventView, res: Response): EventBody {
  res.setHeader('ETag', etagOf(view.version));
  return { ...view, startsAt: view.startsAt.toISOString() };
}

@Controller('events')
export class EventsController {
  constructor(
    @Inject(CreateEvent) private readonly createEvent: CreateEvent,
    @Inject(GetEvent) private readonly getEvent: GetEvent,
    @Inject(ListSeats) private readonly listSeats: ListSeats,
    @Inject(UpdateEvent) private readonly updateEvent: UpdateEvent,
  ) {}

  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const event = await this.createEvent.execute(parse(eventCreateSchema, body));
    identify(res, { eventId: event.id });
    return toBody(event, res);
  }

  @Get(':id')
  async get(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    identify(res, { eventId: id });
    return toBody(await this.getEvent.execute(id), res);
  }

  /**
   * Checks in order: 428 (no header), 400 (header, body), 404 and 412 (use case). A body that is
   * not even JSON is refused by Express before this runs, so it answers 400 even without header.
   */
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    identify(res, { eventId: id });
    const version = parseIfMatch(ifMatch);
    const changes = parse(eventPatchSchema, body);
    return toBody(await this.updateEvent.execute(id, version, changes), res);
  }

  @Get(':id/seats')
  seats(@Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<SeatView[]> {
    identify(res, { eventId: id });
    return this.listSeats.execute(id);
  }
}
