// First: the instrumentations patch `http`, `express` and `pino` as they load.
import { telemetry } from './telemetry';
import type { Server } from 'node:http';
import { loadApiConfig } from '@seat/infra';
import { createApiApp } from './app';

const IDLE_SWEEP_DELAY_MS = 1000;

async function main(): Promise<void> {
  const config = loadApiConfig(process.env);
  const app = await createApiApp(config);
  const server = (await app.listen(config.port)) as Server;
  // Longer than nginx keeps it: the balancer closes idle connections, not the API.
  server.keepAliveTimeout = 65_000;

  // `close` marks the API as not ready, stops listening, waits for the requests in flight and
  // closes MongoDB, then flushes the telemetry. Exits with 0 (Nest's own hooks would re-raise the signal).
  // A connection that finishes its request meanwhile goes idle and would keep `close` waiting
  // until `keepAliveTimeout`: idle ones are closed as they appear.
  const shutdown = () => {
    // Not at once: the balancer keeps idle connections pooled and may be writing a request onto
    // one; for a moment they are answered `Connection: close` and leave on their own.
    let sweep: NodeJS.Timeout | undefined;
    const sweepStart = setTimeout(() => {
      sweep = setInterval(() => {
        server.closeIdleConnections();
      }, 100);
    }, IDLE_SWEEP_DELAY_MS);
    app
      .close()
      .catch((error: unknown) => {
        process.stderr.write(`shutdown failed: ${String(error)}\n`);
        process.exitCode = 1;
      })
      .then(() => telemetry.shutdown())
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(sweepStart);
        clearInterval(sweep);
        process.exit();
      });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
