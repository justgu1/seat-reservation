import os from 'node:os';
import { MongoClient } from 'mongodb';

const PING_TIMEOUT_MS = 2000;
/** Longer than an election, so a failover is ridden out instead of failing the request. */
const SERVER_SELECTION_TIMEOUT_MS = 15_000;

/**
 * Connects lazily: the process boots even while MongoDB is still unreachable.
 * The driver loads `os` with a dynamic `import()` unless it is handed in, and Jest's sandbox
 * rejects that without `--experimental-vm-modules`.
 */
export function createMongoClient(uri: string): MongoClient {
  return new MongoClient(uri, {
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
    runtimeAdapters: { os },
  });
}

/**
 * Bounded only for this probe, even when an open connection stops answering: the abort
 * signal also releases the hung command and its connection.
 */
export function isMongoReachable(client: MongoClient): Promise<boolean> {
  return client
    .db()
    .command({ ping: 1 }, { signal: AbortSignal.timeout(PING_TIMEOUT_MS) })
    .then(
      () => true,
      () => false,
    );
}
