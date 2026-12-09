import { z } from 'zod';

const mongoUri = z
  .url({ protocol: /^mongodb(\+srv)?$/ })
  .refine((uri) => URL.canParse(uri) && new URL(uri).pathname.length > 1, 'must name a database');

const mongoEnv = z.object({ MONGODB_URI: mongoUri });

const apiEnv = mongoEnv.extend({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // At most a day: far beyond any sensible hold, and well inside the range of a Date.
  HOLD_TTL_SECONDS: z.coerce.number().int().min(1).max(86_400).default(120),
});

export interface ApiConfig {
  mongodbUri: string;
  port: number;
  holdTtlSeconds: number;
}

function parseEnv<T>(schema: z.ZodType<T>, env: NodeJS.ProcessEnv): T {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export function loadMongoUri(env: NodeJS.ProcessEnv): string {
  return parseEnv(mongoEnv, env).MONGODB_URI;
}

export function loadApiConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const { MONGODB_URI, PORT, HOLD_TTL_SECONDS } = parseEnv(apiEnv, env);
  return { mongodbUri: MONGODB_URI, port: PORT, holdTtlSeconds: HOLD_TTL_SECONDS };
}

const seedEnv = mongoEnv.extend({ SEED_ENABLED: z.stringbool().default(true) });

export interface SeedConfig {
  mongodbUri: string;
  enabled: boolean;
}

export function loadSeedConfig(env: NodeJS.ProcessEnv): SeedConfig {
  const { MONGODB_URI, SEED_ENABLED } = parseEnv(seedEnv, env);
  return { mongodbUri: MONGODB_URI, enabled: SEED_ENABLED };
}

const idempotencyEnv = z.object({
  // Up to a year: the TTL index takes it in seconds, and a longer memory is hardly a "key".
  IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().min(1).max(31_536_000).default(86_400),
});

/** Read by the migration that creates the TTL index of the Idempotency Keys. */
export function loadIdempotencyTtlSeconds(env: NodeJS.ProcessEnv): number {
  return parseEnv(idempotencyEnv, env).IDEMPOTENCY_TTL_SECONDS;
}
