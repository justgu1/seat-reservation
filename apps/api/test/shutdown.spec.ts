import { type ChildProcess, spawn } from 'node:child_process';
import { get } from 'node:http';
import { connect, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { migrate, mongoUri, startMongo } from './support/mongo';
import { startSlowProxy } from './support/slow-proxy';

// Runs the compiled process, as the container does; `npm test` builds it first.
const MAIN = join(__dirname, '../dist/main.js');

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  at: number;
}

interface Running {
  port: number;
  child: ChildProcess;
  exited: Promise<Exit>;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const request = (port: number, path: string) =>
  new Promise<{ status: number; at: number }>((resolve, reject) => {
    get({ port, host: '127.0.0.1', path, agent: false }, (response) => {
      response.resume();
      response.on('end', () => {
        resolve({ status: response.statusCode ?? 0, at: Date.now() });
      });
    }).on('error', reject);
  });

async function startProcess(uri: string): Promise<Running> {
  const port = await freePort();
  const child = spawn(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH, MONGODB_URI: uri, PORT: String(port) },
    stdio: 'ignore',
  });
  const exited = new Promise<Exit>((resolve) => {
    child.on('exit', (code, signal) => {
      resolve({ code, signal, at: Date.now() });
    });
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    const live = await request(port, '/health/live').catch(() => null);
    if (live?.status === 200) return { port, child, exited };
    await sleep(100);
  }
  child.kill('SIGKILL');
  throw new Error('the API did not start');
}

const refused = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.on('connect', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => {
      resolve(true);
    });
  });

describe('SIGTERM on the API process', () => {
  let mongo: StartedMongoDBContainer;
  let proxy: Awaited<ReturnType<typeof startSlowProxy>>;
  let api: Running;
  let seatsPath: string;

  beforeAll(async () => {
    mongo = await startMongo();
    migrate(mongoUri(mongo));
    proxy = await startSlowProxy(mongo.getHost(), mongo.getMappedPort(27017));
  }, 180_000);

  afterAll(async () => {
    proxy.close();
    await mongo.stop();
  });

  beforeEach(async () => {
    proxy.delay(0);
    api = await startProcess(mongoUri(mongo, proxy.port));
    const created = await fetch(`http://127.0.0.1:${String(api.port)}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Show',
        startsAt: '2027-09-01T20:00:00Z',
        rows: 1,
        seatsPerRow: 3,
      }),
    });
    seatsPath = `/events/${((await created.json()) as { id: string }).id}/seats`;
  }, 30_000);

  afterEach(() => {
    api.child.kill('SIGKILL');
  });

  it('finishes the request in flight, then exits cleanly', async () => {
    proxy.delay(300);
    const inFlight = request(api.port, seatsPath);
    await sleep(150);

    api.child.kill('SIGTERM');

    const [response, exit] = await Promise.all([inFlight, api.exited]);
    expect(response.status).toBe(200);
    expect(exit).toMatchObject({ code: 0, signal: null });
    expect(exit.at).toBeGreaterThanOrEqual(response.at);
  }, 30_000);

  it('stops accepting connections, and a request already on a connection gets 503 from ready', async () => {
    proxy.delay(300);
    const inFlight = request(api.port, seatsPath);
    // A request still being sent when the signal arrives: the connection is not idle.
    const late = connect(api.port, '127.0.0.1');
    let answer = '';
    late.on('data', (chunk) => (answer += String(chunk)));
    late.write('GET /health/ready HTTP/1.1\r\nHost: api\r\n');
    await sleep(150);

    api.child.kill('SIGTERM');
    for (let attempt = 0; attempt < 50 && !(await refused(api.port)); attempt++) await sleep(50);
    expect(await refused(api.port)).toBe(true);
    late.write('\r\n');

    await inFlight;
    await api.exited;
    expect(answer).toMatch(/^HTTP\/1\.1 503/);
    expect(answer).toMatch(/connection: close/i);
  }, 30_000);
});
