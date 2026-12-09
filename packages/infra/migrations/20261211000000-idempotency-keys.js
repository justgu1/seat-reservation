const { loadIdempotencyTtlSeconds } = require('../dist/config/config');

module.exports = {
  async up(db) {
    await db.createCollection('idempotency_keys');
    // A key is forgotten after IDEMPOTENCY_TTL_SECONDS; the reservation it made stays (ADR 0006).
    await db
      .collection('idempotency_keys')
      .createIndex(
        { createdAt: 1 },
        { name: 'created_ttl', expireAfterSeconds: loadIdempotencyTtlSeconds(process.env) },
      );
  },

  async down(db) {
    await db.dropCollection('idempotency_keys');
  },
};
