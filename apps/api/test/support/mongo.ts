import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';

/** Tests run the exact image, digest included, that compose.yaml runs. */
function composeMongoImage(): string {
  const compose = readFileSync(join(__dirname, '../../../../compose.yaml'), 'utf8');
  const image = /image: (mongo:\S+)/.exec(compose)?.[1];
  if (!image) throw new Error('compose.yaml has no mongo image');
  return image;
}

export function startMongo(): Promise<StartedMongoDBContainer> {
  return new MongoDBContainer(composeMongoImage()).start();
}

export function mongoUri(mongo: StartedMongoDBContainer, port?: number): string {
  const url = new URL(mongo.getConnectionString());
  if (port) url.port = String(port);
  return `${url.protocol}//${url.host}/seat_reservation?directConnection=true`;
}
