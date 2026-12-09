// First: the instrumentations patch `mongodb`, `amqplib` and `pino` as they load.
import { telemetry } from './telemetry';
import { loadWorkerConfig } from '@seat/infra';
import { log } from './log';
import { startWorker } from './worker';

async function main(): Promise<void> {
  const worker = await startWorker(loadWorkerConfig(process.env), log);
  const shutdown = () => {
    worker
      .stop()
      .catch((error: unknown) => {
        process.stderr.write(`shutdown failed: ${String(error)}\n`);
        process.exitCode = 1;
      })
      .then(() => telemetry.shutdown())
      .catch(() => undefined)
      .finally(() => {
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
