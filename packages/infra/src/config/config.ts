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

const workerEnv = mongoEnv
  .extend({
    RABBITMQ_URL: z.url({ protocol: /^amqps?$/ }),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    PAYMENT_MIN_LATENCY_MS: z.coerce.number().int().min(0).max(60_000).default(200),
    PAYMENT_MAX_LATENCY_MS: z.coerce.number().int().min(0).max(60_000).default(1500),
    PAYMENT_DECLINE_RATE: z.coerce.number().min(0).max(1).default(0.2),
    PAYMENT_TRANSIENT_ERROR_RATE: z.coerce.number().min(0).max(1).default(0),
    PAYMENT_RETRY_DELAYS_MS: z
      .string()
      .default('1000,5000,15000')
      .transform((list) => list.split(',').map((delay) => Number(delay.trim())))
      .pipe(z.array(z.number().int().min(1).max(3_600_000)).min(1).max(10)),
    PAYMENT_PREFETCH: z.coerce.number().int().min(1).max(1000).default(10),
    RELAY_INTERVAL_MS: z.coerce.number().int().min(10).max(60_000).default(500),
    RELAY_LEASE_MS: z.coerce.number().int().min(1000).max(600_000).default(10_000),
    EXPIRATION_INTERVAL_MS: z.coerce.number().int().min(10).max(600_000).default(5000),
  })
  .refine((env) => env.PAYMENT_MIN_LATENCY_MS <= env.PAYMENT_MAX_LATENCY_MS, {
    path: ['PAYMENT_MIN_LATENCY_MS'],
    error: 'must not exceed PAYMENT_MAX_LATENCY_MS',
  });

export interface WorkerConfig {
  mongodbUri: string;
  rabbitmqUrl: string;
  /** Port of the health endpoints. */
  port: number;
  payment: {
    minLatencyMs: number;
    maxLatencyMs: number;
    declineRate: number;
    transientErrorRate: number;
    /** One retry per delay, in order, before the reservation is given up. */
    retryDelaysMs: number[];
    /** Deliveries handled at once by one worker. */
    prefetch: number;
  };
  relay: { intervalMs: number; leaseMs: number };
  /** The Hold expiration sweep. */
  expiration: { intervalMs: number };
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const parsed = parseEnv(workerEnv, env);
  return {
    mongodbUri: parsed.MONGODB_URI,
    rabbitmqUrl: parsed.RABBITMQ_URL,
    port: parsed.PORT,
    payment: {
      minLatencyMs: parsed.PAYMENT_MIN_LATENCY_MS,
      maxLatencyMs: parsed.PAYMENT_MAX_LATENCY_MS,
      declineRate: parsed.PAYMENT_DECLINE_RATE,
      transientErrorRate: parsed.PAYMENT_TRANSIENT_ERROR_RATE,
      retryDelaysMs: parsed.PAYMENT_RETRY_DELAYS_MS,
      prefetch: parsed.PAYMENT_PREFETCH,
    },
    relay: { intervalMs: parsed.RELAY_INTERVAL_MS, leaseMs: parsed.RELAY_LEASE_MS },
    expiration: { intervalMs: parsed.EXPIRATION_INTERVAL_MS },
  };
}
