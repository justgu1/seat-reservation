import { loadSeedConfig } from '../config/config';
import { createMongoClient } from '../mongo/client';
import { seedDemoEvent } from './seed-demo';

/** Entry point of the `migrate` service, after the migrations (ADR 0011). */
async function main(): Promise<void> {
  const { mongodbUri, enabled } = loadSeedConfig(process.env);
  if (!enabled) return;
  const client = createMongoClient(mongodbUri);
  try {
    await seedDemoEvent(client);
  } finally {
    await client.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
