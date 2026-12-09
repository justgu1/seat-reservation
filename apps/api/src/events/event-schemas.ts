import { z } from 'zod';

const name = z.string().min(1).max(200);
const startsAt = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const eventPatchSchema = z
  .strictObject({ name: name.optional(), startsAt: startsAt.optional() })
  .refine((body) => Object.keys(body).length > 0, 'Informe name, startsAt ou os dois');

export const eventCreateSchema = z.strictObject({
  name,
  startsAt,
  rows: z.int().min(1).max(26),
  seatsPerRow: z.int().min(1).max(100),
});
