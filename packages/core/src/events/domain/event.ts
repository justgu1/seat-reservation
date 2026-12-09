export type SeatStatus = 'AVAILABLE' | 'HELD' | 'SOLD';

export interface Event {
  id: string;
  name: string;
  startsAt: Date;
  rows: number;
  seatsPerRow: number;
  /** Starts at 1 and only changes when the event itself is edited. */
  version: number;
}

export interface Seat {
  eventId: string;
  /** `B7`: row letter and number. */
  seatId: string;
  row: string;
  number: number;
  status: SeatStatus;
  reservationId: string | null;
}

export interface SeatCounters {
  total: number;
  available: number;
  held: number;
  sold: number;
}

export interface EventDraft {
  name: string;
  startsAt: Date;
  rows: number;
  seatsPerRow: number;
}

/** What an edit may change; at least one field is present. */
export interface EventChanges {
  name?: string | undefined;
  startsAt?: Date | undefined;
}

export const INITIAL_VERSION = 1;

/** Rows are letters from `A`, seats are numbered from 1; every seat starts AVAILABLE. */
export function buildSeats(eventId: string, rows: number, seatsPerRow: number): Seat[] {
  const seats: Seat[] = [];
  for (let r = 0; r < rows; r++) {
    const row = String.fromCharCode('A'.charCodeAt(0) + r);
    for (let number = 1; number <= seatsPerRow; number++) {
      seats.push({
        eventId,
        seatId: `${row}${String(number)}`,
        row,
        number,
        status: 'AVAILABLE',
        reservationId: null,
      });
    }
  }
  return seats;
}

export function newEvent(id: string, draft: EventDraft): Event {
  return { id, ...draft, version: INITIAL_VERSION };
}

export function countersOfNewEvent({ rows, seatsPerRow }: EventDraft): SeatCounters {
  const total = rows * seatsPerRow;
  return { total, available: total, held: 0, sold: 0 };
}

export const SEAT_ID = /^(?<row>[A-Z])(?<number>[1-9]\d*)$/;

/** Whether the event has a seat with this id, deduced from its dimensions. */
export function eventHasSeat({ rows, seatsPerRow }: Event, seatId: string): boolean {
  const parts = SEAT_ID.exec(seatId)?.groups;
  if (!parts) return false;
  const row = String(parts.row).charCodeAt(0) - 'A'.charCodeAt(0);
  return row < rows && Number(parts.number) <= seatsPerRow;
}
