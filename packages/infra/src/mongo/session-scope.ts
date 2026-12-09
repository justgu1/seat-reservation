import { AsyncLocalStorage } from 'node:async_hooks';
import type { ClientSession } from 'mongodb';

/** The transaction session of the running unit of work, if any (ADR 0010). */
export const sessionScope = new AsyncLocalStorage<ClientSession>();
