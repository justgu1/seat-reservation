import { loadWorkerConfig } from '@seat/infra';
import { jsonLog } from './log';
import { startWorker } from './worker';

async function main(): Promise<void> {
  const worker = await startWorker(loadWorkerConfig(process.env), jsonLog);
  const shutdown = () => {
    void worker.stop().then(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
