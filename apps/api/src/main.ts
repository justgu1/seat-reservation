import type { Server } from 'node:http';
import { loadApiConfig } from '@seat/infra';
import { createApiApp } from './app';

async function main(): Promise<void> {
  const config = loadApiConfig(process.env);
  const app = await createApiApp(config);
  app.enableShutdownHooks();
  const server = (await app.listen(config.port)) as Server;
  // Longer than nginx keeps it: the balancer closes idle connections, not the API.
  server.keepAliveTimeout = 65_000;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
