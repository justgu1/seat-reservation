import 'reflect-metadata';
import {
  type DynamicModule,
  Inject,
  type INestApplication,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type ApiConfig, createMongoClient } from '@seat/infra';
import { MongoClient } from 'mongodb';
import { HealthController } from './health.controller';

@Module({})
export class ApiModule implements OnApplicationShutdown {
  constructor(@Inject(MongoClient) private readonly mongo: MongoClient) {}

  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: ApiModule,
      controllers: [HealthController],
      providers: [{ provide: MongoClient, useFactory: () => createMongoClient(config.mongodbUri) }],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.mongo.close();
  }
}

export function createApiApp(config: ApiConfig): Promise<INestApplication> {
  return NestFactory.create(ApiModule.forRoot(config), { logger: ['error', 'warn'] });
}
