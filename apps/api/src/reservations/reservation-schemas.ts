import { MAX_SEATS_PER_RESERVATION } from '@seat/core';
import { z } from 'zod';

export const idempotencyKeySchema = z.string().min(1).max(64);

export const reservationCreateSchema = z.strictObject({
  seatIds: z
    .array(z.string().regex(/^[A-Z][1-9][0-9]*$/))
    .min(1)
    .max(MAX_SEATS_PER_RESERVATION)
    .refine((ids) => new Set(ids).size === ids.length, 'seatIds não pode repetir assentos'),
});
