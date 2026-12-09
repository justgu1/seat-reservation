import type {
  AggregateOptions,
  ClientSession,
  Collection,
  Db,
  Document,
  Filter,
  FindCursor,
  OptionalUnlessRequiredId,
  UpdateFilter,
  WithId,
} from 'mongodb';
import { sessionScope } from './session-scope';

/** Reads join the running transaction, if there is one. */
function readScope(): { session?: ClientSession } {
  const session = sessionScope.getStore();
  return session ? { session } : {};
}

function requireTransaction(): ClientSession {
  const session = sessionScope.getStore();
  if (!session) throw new Error('This write must run inside UnitOfWork.run');
  return session;
}

/**
 * The only way repositories reach a collection: every operation carries the active session,
 * and writes refuse to run without one. The lint forbids `db.collection()` anywhere else.
 */
export class ScopedCollection<T extends Document> {
  private constructor(private readonly collection: Collection<T>) {}

  static open<T extends Document>(db: Db, name: string): ScopedCollection<T> {
    return new ScopedCollection(db.collection<T>(name));
  }

  async insertOne(doc: OptionalUnlessRequiredId<T>): Promise<void> {
    await this.collection.insertOne(doc, { session: requireTransaction() });
  }

  async insertMany(docs: OptionalUnlessRequiredId<T>[]): Promise<void> {
    await this.collection.insertMany(docs, { session: requireTransaction() });
  }

  /** How many documents changed, in one atomic step per document. */
  async updateMany(filter: Filter<T>, update: UpdateFilter<T>): Promise<number> {
    const result = await this.collection.updateMany(filter, update, {
      session: requireTransaction(),
    });
    return result.modifiedCount;
  }

  /** Atomic conditional update of one document: the updated one, or `null` if none matched. */
  findOneAndUpdate(filter: Filter<T>, update: UpdateFilter<T>): Promise<WithId<T> | null> {
    return this.collection.findOneAndUpdate(filter, update, {
      session: requireTransaction(),
      returnDocument: 'after',
    });
  }

  findOne(filter: Filter<T>): Promise<WithId<T> | null> {
    return this.collection.findOne(filter, readScope());
  }

  find(filter: Filter<T>): FindCursor<WithId<T>> {
    return this.collection.find(filter, readScope());
  }

  aggregate<R extends Document>(pipeline: Document[]): Promise<R[]> {
    const options: AggregateOptions = readScope();
    return this.collection.aggregate<R>(pipeline, options).toArray();
  }
}
