import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { MongoClient } from 'mongodb';

const PING_TIMEOUT_MS = 2000;

/**
 * Connects lazily: the process boots even while MongoDB is still unreachable.
 * The driver loads `os` with a dynamic `import()` unless it is handed in, and Jest's sandbox
 * rejects that without `--experimental-vm-modules`.
 */
export function createMongoClient(uri: string): MongoClient {
  return new MongoClient(uri, {
    serverSelectionTimeoutMS: PING_TIMEOUT_MS,
    runtimeAdapters: { os },
  });
}

/** Bounded even when an open connection stops answering, which server selection does not cover. */
export async function isMongoReachable(client: MongoClient): Promise<boolean> {
  const timer = new AbortController();
  const ping = client
    .db()
    .command({ ping: 1 })
    .then(
      () => true,
      () => false,
    );
  const timeout = delay(PING_TIMEOUT_MS, false, { signal: timer.signal }).catch(() => false);
  try {
    return await Promise.race([ping, timeout]);
  } finally {
    timer.abort();
  }
}
