export { DomainError, type DomainErrorCode } from './errors';
export { CreateEvent } from './events/create-event';
export type { Event, EventDraft, Seat, SeatCounters, SeatStatus } from './events/event';
export { buildSeats } from './events/event';
export { GetEvent } from './events/get-event';
export { ListSeats } from './events/list-seats';
export type { EventRepository, IdGenerator, SeatRepository, UnitOfWork } from './events/ports';
export type { EventView, SeatView } from './events/views';
