import { eventHasSeat, newEvent } from '../../src/events/domain/event';
import {
  newReservation,
  requestFingerprint,
  reservationCreated,
} from '../../src/reservations/domain/reservation';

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
      paymentAttempts: 0,
      approvalDiscardedAt: null,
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

describe('the fingerprint of a reservation request', () => {
  const base = { eventId: EVENT_ID, seatIds: ['A1', 'A2'], traceparent: null };

  it('is a SHA-256 hex digest', () => {
    expect(requestFingerprint(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not depend on the order of the seats', () => {
    expect(requestFingerprint({ ...base, seatIds: ['A2', 'A1'] })).toBe(requestFingerprint(base));
  });

  it('does not depend on the trace context', () => {
    const traced = {
      ...base,
      traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
    };
    expect(requestFingerprint(traced)).toBe(requestFingerprint(base));
  });

  it('changes with the seats and with the event', () => {
    const other = requestFingerprint({ ...base, seatIds: ['A1', 'A3'] });
    const elsewhere = requestFingerprint({
      ...base,
      eventId: '019b0000-0000-7000-8000-000000000002',
    });
    expect(new Set([requestFingerprint(base), other, elsewhere]).size).toBe(3);
  });

  it('cannot be forged by moving a boundary between event and seats', () => {
    const a = requestFingerprint({ eventId: 'e', seatIds: ['1A'], traceparent: null });
    const b = requestFingerprint({ eventId: 'e1', seatIds: ['A'], traceparent: null });
    expect(a).not.toBe(b);
  });
});
