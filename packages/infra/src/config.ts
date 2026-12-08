import { z } from 'zod';

const apiEnv = z.object({
  MONGODB_URI: z.url({ protocol: /^mongodb(\+srv)?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export interface ApiConfig {
  mongodbUri: string;
  port: number;
}

export function loadApiConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const parsed = apiEnv.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return { mongodbUri: parsed.data.MONGODB_URI, port: parsed.data.PORT };
}
