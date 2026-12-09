import type {
  AggregateOptions,
  ClientSession,
  Collection,
  Db,
  Document,
  Filter,
  FindCursor,
  OptionalUnlessRequiredId,
  Sort,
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

  /** Whether the one matching document changed, in one atomic step. */
  async updateOne(filter: Filter<T>, update: UpdateFilter<T>): Promise<boolean> {
    const result = await this.collection.updateOne(filter, update, {
      session: requireTransaction(),
    });
    return result.modifiedCount === 1;
  }

  /**
   * Takes one document with an atomic update, oldest by `sort` first. A single-document update
   * needs no transaction, so this is for work that must not wait for one (the outbox lease).
   */
  claimOne(filter: Filter<T>, update: UpdateFilter<T>, sort: Sort): Promise<WithId<T> | null> {
    return this.collection.findOneAndUpdate(filter, update, { sort, returnDocument: 'after' });
  }

  /** Atomic update of one document, outside any transaction (see `claimOne`): whether it changed. */
  async updateOneAtomic(filter: Filter<T>, update: UpdateFilter<T>): Promise<boolean> {
    const result = await this.collection.updateOne(filter, update);
    return result.modifiedCount === 1;
  }

  /**
   * The matching document, inserted from `insert` first when there is none, in one atomic step
   * outside any transaction: concurrent calls all get the one that was inserted.
   */
  async findOrInsert(filter: Filter<T>, insert: OptionalUnlessRequiredId<T>): Promise<WithId<T>> {
    const found = await this.collection.findOneAndUpdate(
      filter,
      { $setOnInsert: insert } as UpdateFilter<T>,
      { upsert: true, returnDocument: 'after' },
    );
    if (!found) throw new Error('An upsert returned no document');
    return found;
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

  aggregate<R extends Document>(pipeline: Document[], signal?: AbortSignal): Promise<R[]> {
    const options: AggregateOptions = { ...readScope(), ...(signal ? { signal } : {}) };
    return this.collection.aggregate<R>(pipeline, options).toArray();
  }
}
