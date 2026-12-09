import { z } from 'zod';

export const eventCreateSchema = z.strictObject({
  name: z.string().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  rows: z.int().min(1).max(26),
  seatsPerRow: z.int().min(1).max(100),
});
