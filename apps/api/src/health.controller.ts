import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { isMongoReachable } from '@seat/infra';
import { MongoClient } from 'mongodb';

interface Health {
  status: 'ok';
}

@Controller('health')
export class HealthController {
  constructor(@Inject(MongoClient) private readonly mongo: MongoClient) {}

  @Get('live')
  live(): Health {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<Health> {
    if (!(await isMongoReachable(this.mongo))) {
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
    return { status: 'ok' };
  }
}
