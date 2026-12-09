import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { DEMO_EVENT_ID } from '@seat/infra';
import { mongoUri } from '../support/mongo';
import { startApi, type TestApi } from '../support/api';

// Runs the compiled seed, as the `migrate` service does; `npm test` builds it first.
const SEED = join(__dirname, '../../../../packages/infra/dist/seed/seed.js');

describe('the demonstration event', () => {
  let api: TestApi;
  const seed = (env: Record<string, string>) =>
    spawnSync(process.execPath, [SEED], {
      env: { PATH: process.env.PATH, MONGODB_URI: mongoUri(api.mongo), ...env },
      encoding: 'utf8',
    });
  const demo = () => api.http().get(`/events/${DEMO_EVENT_ID}`);

  beforeAll(async () => {
    api = await startApi();
  }, 180_000);
  afterAll(async () => {
    await api.stop();
  });

  it('is not created when SEED_ENABLED is false', async () => {
    expect(seed({ SEED_ENABLED: 'false' }).status).toBe(0);

    await demo().expect(404);
  });

  it('is created with 10 rows of 20 seats, and running the seed again changes nothing', async () => {
    expect(seed({}).status).toBe(0);
    expect(seed({ SEED_ENABLED: 'true' }).status).toBe(0);

    const res = await demo().expect(200);
    expect((res.body as { seats: unknown }).seats).toEqual({
      total: 200,
      available: 200,
      held: 0,
      sold: 0,
    });
  });

  it('fails the process on an invalid SEED_ENABLED', () => {
    expect(seed({ SEED_ENABLED: 'maybe' }).status).toBe(1);
  });
});
