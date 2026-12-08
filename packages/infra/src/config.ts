import { z } from 'zod';

const mongoUri = z
  .url({ protocol: /^mongodb(\+srv)?$/ })
  .refine((uri) => URL.canParse(uri) && new URL(uri).pathname.length > 1, 'must name a database');

const mongoEnv = z.object({ MONGODB_URI: mongoUri });

const apiEnv = mongoEnv.extend({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export interface ApiConfig {
  mongodbUri: string;
  port: number;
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
  const { MONGODB_URI, PORT } = parseEnv(apiEnv, env);
  return { mongodbUri: MONGODB_URI, port: PORT };
}
