module.exports = {
  async up(db) {
    await db.createCollection('events');
    await db.createCollection('seats');
    const seats = db.collection('seats');
    await seats.createIndex({ eventId: 1, seatId: 1 }, { unique: true, name: 'event_seat' });
    // Counters by status.
    await seats.createIndex({ eventId: 1, status: 1 }, { name: 'event_status' });
    // The map in natural order.
    await seats.createIndex({ eventId: 1, row: 1, number: 1 }, { name: 'event_row_number' });
  },

  async down(db) {
    await db.dropCollection('seats');
    await db.dropCollection('events');
  },
};
