import 'reflect-metadata';
import {
  type DynamicModule,
  Inject,
  type INestApplication,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import {
  CreateEvent,
  CreateReservation,
  GetEvent,
  GetReservation,
  ListSeats,
  UpdateEvent,
} from '@seat/core';
import {
  type ApiConfig,
  createMongoAdapters,
  createMongoClient,
  logWith,
  type MongoAdapters,
  reservationTelemetry,
} from '@seat/infra';
import type { NextFunction, Request, Response } from 'express';
import { MongoClient } from 'mongodb';
import { JsonLogger } from './logging/json-logger';
import { logger } from './logging/logger';
import { requestLog } from './logging/request-log';
import { ErrorFilter } from './http/error.filter';
import { EventsController } from './events/events.controller';
import { ReservationsController } from './reservations/reservations.controller';
import { Draining } from './health/draining';
import { HealthController } from './health/health.controller';

const ADAPTERS = Symbol('ADAPTERS');

@Module({})
export class ApiModule implements OnApplicationShutdown {
  constructor(@Inject(MongoClient) private readonly mongo: MongoClient) {}

  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: ApiModule,
      controllers: [HealthController, EventsController, ReservationsController],
      providers: [
        { provide: MongoClient, useFactory: () => createMongoClient(config.mongodbUri) },
        { provide: ADAPTERS, useFactory: createMongoAdapters, inject: [MongoClient] },
        Draining,
        { provide: APP_FILTER, useClass: ErrorFilter },
        {
          provide: CreateEvent,
          useFactory: (a: MongoAdapters) => new CreateEvent(a.unitOfWork, a.events, a.seats, a.ids),
          inject: [ADAPTERS],
        },
        {
          provide: GetEvent,
          useFactory: (a: MongoAdapters) => new GetEvent(a.events, a.seats),
          inject: [ADAPTERS],
        },
        {
          provide: UpdateEvent,
          useFactory: (a: MongoAdapters) => new UpdateEvent(a.unitOfWork, a.events, a.seats),
          inject: [ADAPTERS],
        },
        {
          provide: CreateReservation,
          useFactory: (a: MongoAdapters) =>
            new CreateReservation({
              ...a,
              holdTtlSeconds: config.holdTtlSeconds,
              observer: reservationTelemetry(logWith(logger)),
            }),
          inject: [ADAPTERS],
        },
        {
          provide: GetReservation,
          useFactory: (a: MongoAdapters) => new GetReservation(a.reservations),
          inject: [ADAPTERS],
        },
        {
          provide: ListSeats,
          useFactory: (a: MongoAdapters) => new ListSeats(a.events, a.seats),
          inject: [ADAPTERS],
        },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.mongo.close();
  }
}

export async function createApiApp(config: ApiConfig): Promise<INestApplication> {
  const app = await NestFactory.create(ApiModule.forRoot(config), { logger: new JsonLogger() });
  app.use(requestLog);
  // A replica shutting down answers `Connection: close`, so that the balancer stops reusing its
  // pooled connections instead of finding them closed under a request it already sent.
  const draining = app.get(Draining);
  app.use((_request: Request, response: Response, next: NextFunction) => {
    if (draining.isDraining) response.setHeader('Connection', 'close');
    next();
  });
  return app;
}
