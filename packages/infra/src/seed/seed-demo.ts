import { CreateEvent } from '@seat/core';
import type { MongoClient } from 'mongodb';
import { createMongoAdapters } from '../mongo/adapters';

/** Fixed, so that running the seed again finds the event it already made. */
export const DEMO_EVENT_ID = '019b0000-0000-7000-8000-00000000d3a0';

/** Creates the demonstration event, 10 rows of 20 seats, unless it already exists. */
export async function seedDemoEvent(client: MongoClient): Promise<boolean> {
  const { unitOfWork, events, seats, ids } = createMongoAdapters(client);
  if (await events.findById(DEMO_EVENT_ID)) return false;
  const draft = {
    name: 'Evento de demonstração',
    startsAt: new Date('2027-06-01T20:00:00Z'),
    rows: 10,
    seatsPerRow: 20,
  };
  await new CreateEvent(unitOfWork, events, seats, ids).execute(draft, DEMO_EVENT_ID);
  return true;
}
