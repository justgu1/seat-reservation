export interface UnitOfWork {
  /** Everything the callback writes commits together or not at all. */
  run<T>(work: () => Promise<T>): Promise<T>;
}
