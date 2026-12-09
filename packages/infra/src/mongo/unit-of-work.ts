import type { UnitOfWork } from '@seat/core';
import type { MongoClient } from 'mongodb';
import { sessionScope } from './session-scope';

export class MongoUnitOfWork implements UnitOfWork {
  constructor(private readonly client: MongoClient) {}

  /** Joins the running transaction when there is one. Never run work in parallel inside it. */
  run<T>(work: () => Promise<T>): Promise<T> {
    if (sessionScope.getStore()) return work();
    return this.client.withSession((session) =>
      session.withTransaction(() => sessionScope.run(session, work), {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      }),
    );
  }
}
