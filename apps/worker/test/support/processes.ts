import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FakeCollector } from '../../../api/test/support/fake-collector';

// The compiled processes, as the containers run them; `npm test` builds them first.
const MAIN = {
  api: join(__dirname, '../../../api/dist/main.js'),
  worker: join(__dirname, '../../dist/main.js'),
};

export interface Running {
  base: string;
  child: ChildProcess;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Starts a process exporting to the collector in short intervals and waits for it to answer. */
export async function startProcess(
  name: keyof typeof MAIN,
  collector: FakeCollector,
  env: Record<string, string>,
): Promise<Running> {
  const port = await freePort();
  const child = spawn(process.execPath, [MAIN[name]], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      OTEL_METRIC_EXPORT_INTERVAL: '300',
      OTEL_BSP_SCHEDULE_DELAY: '100',
      OTEL_BLRP_SCHEDULE_DELAY: '100',
      ...env,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const base = `http://127.0.0.1:${String(port)}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await fetch(`${base}/health/live`).catch(() => null))?.ok) return { base, child };
    await sleep(100);
  }
  await kill({ base, child });
  throw new Error(`${name} did not answer on ${base}`);
}

export async function kill({ child }: Running): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}
