import { CreateReservation, type CreateReservationDeps } from '../../src';
import { requestFingerprint } from '../../src/reservations/domain/reservation';

const request = { eventId: 'event-1', seatIds: ['A1'], traceparent: null };

/** The seats are taken, and the transaction must not be opened to find that out. */
function takenSeats(idempotencyKeys: CreateReservationDeps['idempotencyKeys']) {
  const deps = {
    events: { findById: () => Promise.resolve({ id: 'event-1', rows: 1, seatsPerRow: 2 }) },
    seats: { firstUnavailable: () => Promise.resolve('A1') },
    reservations: {
      findById: () =>
        Promise.resolve({
          id: 'reservation-1',
          ...request,
          status: 'PENDING',
          createdAt: new Date(0),
          updatedAt: new Date(0),
        }),
    },
    idempotencyKeys,
    unitOfWork: { run: () => Promise.reject(new Error('opened a transaction')) },
    observer: { created: () => undefined, replayed: () => undefined },
  };
  return new CreateReservation(deps as unknown as CreateReservationDeps);
}

describe('CreateReservation with seats already taken', () => {
  const stored = {
    key: 'key-1',
    fingerprint: requestFingerprint(request),
    reservationId: 'reservation-1',
    createdAt: new Date(0),
  };

  it('refuses without opening a transaction', async () => {
    const useCase = takenSeats({ find: () => Promise.resolve(null), insert: jest.fn() });

    await expect(useCase.execute(request, 'key-1')).rejects.toMatchObject({
      code: 'SEAT_UNAVAILABLE',
      message: 'Assento A1 indisponível',
    });
  });

  it('replays a resend whose first request committed after the key was looked up', async () => {
    const find = jest.fn().mockResolvedValueOnce(null).mockResolvedValue(stored);
    const useCase = takenSeats({ find, insert: jest.fn() });

    await expect(useCase.execute(request, 'key-1')).resolves.toMatchObject({ id: 'reservation-1' });
  });
});
