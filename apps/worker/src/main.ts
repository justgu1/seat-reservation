import { loadWorkerConfig } from '@seat/infra';
import { jsonLog } from './log';
import { startWorker } from './worker';

async function main(): Promise<void> {
  const worker = await startWorker(loadWorkerConfig(process.env), jsonLog);
  const shutdown = () => {
    worker
      .stop()
      .catch((error: unknown) => {
        process.stderr.write(`shutdown failed: ${String(error)}\n`);
        process.exitCode = 1;
      })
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
