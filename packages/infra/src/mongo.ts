import { MongoClient } from 'mongodb';

const SERVER_SELECTION_TIMEOUT_MS = 2000;

/** Connects lazily: the process boots even while MongoDB is still unreachable. */
export function createMongoClient(uri: string): MongoClient {
  return new MongoClient(uri, { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS });
}

export async function isMongoReachable(client: MongoClient): Promise<boolean> {
  try {
    await client.db().command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
