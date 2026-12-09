import { MAX_SEATS_PER_RESERVATION, SEAT_ID } from '@seat/core';
import { z } from 'zod';

export const idempotencyKeySchema = z.string().min(1).max(64);

export const reservationCreateSchema = z.strictObject({
  seatIds: z
    .array(z.string().regex(SEAT_ID))
    .min(1)
    .max(MAX_SEATS_PER_RESERVATION)
    .refine((ids) => new Set(ids).size === ids.length, 'seatIds não pode repetir assentos'),
});
