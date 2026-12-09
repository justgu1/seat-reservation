import { DomainError } from '../../shared/errors';
import type { ReservationRepository } from '../ports/reservation-repository';
import { type ReservationView, toReservationView } from './views';

export class GetReservation {
  constructor(private readonly reservations: ReservationRepository) {}

  async execute(id: string): Promise<ReservationView> {
    const reservation = await this.reservations.findById(id);
    if (!reservation) throw new DomainError('NOT_FOUND', 'Reserva não encontrada');
    return toReservationView(reservation);
  }
}
