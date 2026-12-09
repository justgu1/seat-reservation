const PUBLISHED_TTL_SECONDS = 24 * 60 * 60;

module.exports = {
  async up(db) {
    const outbox = db.collection('outbox');
    // The relay's claim: unpublished messages, oldest first.
    await outbox.createIndex({ publishedAt: 1, createdAt: 1 }, { name: 'published_created' });
    // A published message is only kept for a day; unpublished ones (`null`) never expire.
    await outbox.createIndex(
      { publishedAt: 1 },
      { name: 'published_ttl', expireAfterSeconds: PUBLISHED_TTL_SECONDS },
    );
    // Selling or releasing the seats of a reservation.
    await db.collection('seats').createIndex({ reservationId: 1 }, { name: 'reservation' });
  },

  async down(db) {
    await db.collection('seats').dropIndex('reservation');
    const outbox = db.collection('outbox');
    await outbox.dropIndex('published_ttl');
    await outbox.dropIndex('published_created');
  },
};
