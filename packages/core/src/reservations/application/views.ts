import type { Reservation, ReservationStatus } from '../domain/reservation';

export interface ReservationView {
  id: string;
  eventId: string;
  seatIds: string[];
  status: ReservationStatus;
  createdAt: Date;
  updatedAt: Date;
}

export function toReservationView(reservation: Reservation): ReservationView {
  const { id, eventId, seatIds, status, createdAt, updatedAt } = reservation;
  return { id, eventId, seatIds, status, createdAt, updatedAt };
}
