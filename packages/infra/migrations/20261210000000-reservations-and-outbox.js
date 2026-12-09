module.exports = {
  async up(db) {
    await db.createCollection('reservations');
    await db.createCollection('outbox');
    // The hold-expiration sweep: PENDING reservations by deadline.
    await db
      .collection('reservations')
      .createIndex({ status: 1, expiresAt: 1 }, { name: 'status_expires' });
  },

  async down(db) {
    await db.dropCollection('outbox');
    await db.dropCollection('reservations');
  },
};
