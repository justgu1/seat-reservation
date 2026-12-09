import {
  buildSeats,
  countersOfNewEvent,
  INITIAL_VERSION,
  newEvent,
} from '../../src/events/domain/event';

const EVENT_ID = '019b0000-0000-7000-8000-000000000001';

describe('building the seats of an event', () => {
  it('names seats by row letter and number from 1, row by row', () => {
    const ids = buildSeats(EVENT_ID, 2, 3).map((seat) => seat.seatId);

    expect(ids).toEqual(['A1', 'A2', 'A3', 'B1', 'B2', 'B3']);
  });

  it('starts every seat AVAILABLE, without a reservation, in its event', () => {
    const seats = buildSeats(EVENT_ID, 1, 2);

    expect(seats).toEqual([
      {
        eventId: EVENT_ID,
        seatId: 'A1',
        row: 'A',
        number: 1,
        status: 'AVAILABLE',
        reservationId: null,
      },
      {
        eventId: EVENT_ID,
        seatId: 'A2',
        row: 'A',
        number: 2,
        status: 'AVAILABLE',
        reservationId: null,
      },
    ]);
  });

  it('reaches row Z with seat 100 at the limits', () => {
    const seats = buildSeats(EVENT_ID, 26, 100);

    expect(seats).toHaveLength(2600);
    expect(seats.at(-1)?.seatId).toBe('Z100');
  });
});

describe('a new event', () => {
  const draft = {
    name: 'Show',
    startsAt: new Date('2027-01-01T00:00:00Z'),
    rows: 2,
    seatsPerRow: 5,
  };

  it('starts at version 1', () => {
    expect(newEvent(EVENT_ID, draft).version).toBe(INITIAL_VERSION);
    expect(INITIAL_VERSION).toBe(1);
  });

  it('has every seat available', () => {
    expect(countersOfNewEvent(draft)).toEqual({ total: 10, available: 10, held: 0, sold: 0 });
  });
});
