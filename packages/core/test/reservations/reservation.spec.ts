import { eventHasSeat, newEvent } from '../../src/events/domain/event';
import { newReservation, reservationCreated } from '../../src/reservations/domain/reservation';

const EVENT_ID = '019b0000-0000-7000-8000-000000000001';

describe('which seats an event has', () => {
  const event = newEvent(EVENT_ID, {
    name: 'Show',
    startsAt: new Date('2027-01-01T00:00:00Z'),
    rows: 2,
    seatsPerRow: 5,
  });

  it.each(['A1', 'A5', 'B1', 'B5'])('has %s', (seatId) => {
    expect(eventHasSeat(event, seatId)).toBe(true);
  });

  it.each(['A0', 'A6', 'C1', 'Z9', 'a1', 'A01', 'AA1', 'A', '1', '', 'A1 '])(
    'does not have %j',
    (seatId) => {
      expect(eventHasSeat(event, seatId)).toBe(false);
    },
  );
});

describe('a new reservation', () => {
  const now = new Date('2027-01-01T10:00:00.000Z');
  const request = { eventId: EVENT_ID, seatIds: ['A1', 'A2'], traceparent: null };

  it('is PENDING, untouched, and expires after the hold TTL counted from creation', () => {
    const reservation = newReservation('r1', request, now, 120);

    expect(reservation).toEqual({
      id: 'r1',
      ...request,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date('2027-01-01T10:02:00.000Z'),
      cancellationReason: null,
    });
  });

  it('announces itself with the trace of the request that made it', () => {
    const traceparent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
    const reservation = newReservation('r1', { ...request, traceparent }, now, 120);

    expect(reservationCreated('m1', reservation)).toEqual({
      id: 'm1',
      type: 'ReservationCreated',
      reservationId: 'r1',
      eventId: EVENT_ID,
      traceparent,
      createdAt: now,
    });
  });
});
