import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { FakeCollector } from './support/fake-collector';
import { migrate, mongoUri, startMongo } from './support/mongo';

// Runs the compiled process, as the container does; `npm test` builds it first.
const MAIN = join(__dirname, '../dist/main.js');
const SECRET = 'a-name-that-must-never-be-in-telemetry';

interface Running {
  base: string;
  child: ChildProcess;
  lines: () => Record<string, unknown>[];
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startApi(uri: string, env: Record<string, string>): Promise<Running> {
  const port = await freePort();
  const child = spawn(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH, MONGODB_URI: uri, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += String(chunk)));
  const base = `http://127.0.0.1:${String(port)}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await fetch(`${base}/health/live`).catch(() => null))?.ok) break;
    await sleep(100);
  }
  return {
    base,
    child,
    lines: () =>
      output
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

const post = (api: Running, path: string, body: unknown) =>
  fetch(`${api.base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const EVENT = { name: SECRET, startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 2 };

describe('the telemetry of the HTTP requests', () => {
  let mongo: StartedMongoDBContainer;
  let collector: FakeCollector;
  const running: Running[] = [];
  const start = async (uri: string, env: Record<string, string>) => {
    const api = await startApi(uri, env);
    running.push(api);
    return api;
  };
  const fast = () => ({
    OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    OTEL_METRIC_EXPORT_INTERVAL: '300',
    OTEL_BSP_SCHEDULE_DELAY: '100',
    OTEL_BLRP_SCHEDULE_DELAY: '100',
  });

  beforeAll(async () => {
    mongo = await startMongo();
    migrate(mongoUri(mongo));
  }, 180_000);
  afterAll(async () => {
    await mongo.stop();
  });
  beforeEach(async () => {
    collector = await FakeCollector.start();
  });
  afterEach(async () => {
    for (const api of running.splice(0)) api.child.kill('SIGKILL');
    await collector.stop();
  });

  /** The span of each request, apart from the ones of what it did. */
  const requestSpans = () =>
    collector.spans().filter((span) => span.attributes['http.request.method']);

  describe('with a collector', () => {
    let api: Running;

    beforeEach(async () => {
      api = await start(mongoUri(mongo), fast());
      await post(api, '/events', EVENT);
      await fetch(`${api.base}/events/00000000-0000-4000-8000-000000000000`);
      await fetch(`${api.base}/health/ready`);
      await collector.until(
        () =>
          collector.points('api.errors').length > 0 &&
          requestSpans().length >= 2 &&
          collector.logs().length >= 2,
      );
    }, 60_000);

    it('measures the duration by method, route and status, without the health checks', () => {
      const points = collector.points('http.server.request.duration').map((p) => p.attributes);

      expect(points).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            'http.request.method': 'POST',
            'http.route': '/events',
            'http.response.status_code': 201,
          }) as unknown,
          expect.objectContaining({
            'http.request.method': 'GET',
            'http.route': '/events/:id',
            'http.response.status_code': 404,
          }) as unknown,
        ]),
      );
      expect(JSON.stringify(points)).not.toContain('/health');
    });

    it('counts the errors by code and route', () => {
      expect(collector.points('api.errors').map((p) => p.attributes)).toEqual([
        { code: 'NOT_FOUND', 'http.route': '/events/:id' },
      ]);
    });

    it('traces each request, except the health checks', () => {
      const requests = requestSpans();

      expect(requests.map((span) => span.attributes['http.route']).sort()).toEqual([
        '/events',
        '/events/:id',
      ]);
      expect(JSON.stringify(collector.spans())).not.toContain('/health');
    });

    it('writes one JSON line per request, tied to its trace', () => {
      const lines = api.lines().filter((line) => line.route === '/events');
      const span = requestSpans().find((s) => s.attributes['http.route'] === '/events');

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'info',
        method: 'POST',
        route: '/events',
        status: 201,
        service: 'api',
        trace_id: span?.traceId,
        span_id: expect.stringMatching(/^[0-9a-f]{16}$/) as unknown,
      });
      expect(lines[0]).toEqual(
        expect.objectContaining({
          durationMs: expect.any(Number) as unknown,
          replica: expect.any(String) as unknown,
        }),
      );
    });

    it('carries the error code in the line of a failed request, and no line for health', () => {
      const lines = api.lines();

      expect(lines.find((line) => line.status === 404)).toMatchObject({
        level: 'info',
        route: '/events/:id',
        code: 'NOT_FOUND',
      });
      expect(lines.some((line) => String(line.route).startsWith('/health'))).toBe(false);
    });

    it('says which Event and Reservation the request was about', async () => {
      const event = (await (await post(api, '/events', EVENT)).json()) as { id: string };
      const path = `/events/${event.id}/reservations`;
      const reserve = (key: string) =>
        fetch(`${api.base}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': key },
          body: JSON.stringify({ seatIds: ['A1'] }),
        });
      const reservation = (await (await reserve('subject-1')).json()) as { id: string };
      await reserve('subject-2');
      await fetch(`${api.base}/reservations/${reservation.id}`);
      await sleep(200);
      const lines = api.lines();
      const both = { eventId: event.id, reservationId: reservation.id };

      expect(lines.filter((line) => line.eventId === event.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ route: '/events', status: 201 }) as unknown,
          expect.objectContaining({ route: '/events/:eventId/reservations', ...both }) as unknown,
          expect.objectContaining({ status: 409, code: 'SEAT_UNAVAILABLE' }) as unknown,
          expect.objectContaining({ route: '/reservations/:id', ...both }) as unknown,
        ]),
      );
    });

    it('keeps out of the line an id that is not one', async () => {
      await fetch(`${api.base}/events/${SECRET}`);
      await fetch(`${api.base}/reservations/${SECRET}`);
      await sleep(200);

      expect(api.lines().filter((line) => line.status === 404)).toHaveLength(3);
      expect(JSON.stringify(api.lines())).not.toContain(SECRET);
    });

    it('sends the same lines to the collector, with the trace of the request', () => {
      const span = requestSpans().find((s) => s.attributes['http.route'] === '/events');
      const record = collector.logs().find((log) => log.traceId === span?.traceId);

      expect(record).toBeDefined();
    });

    it('never puts bodies or headers in telemetry', () => {
      const everything = JSON.stringify([
        api.lines(),
        collector.spans(),
        collector.logs(),
        collector.metricNames(),
      ]);

      expect(everything).not.toContain(SECRET);
      expect(everything.toLowerCase()).not.toContain('content-type');
    });
  });

  it('samples by configuration: no spans at 0, and the metrics stay', async () => {
    const api = await start(mongoUri(mongo), {
      ...fast(),
      OTEL_TRACES_SAMPLER: 'parentbased_traceidratio',
      OTEL_TRACES_SAMPLER_ARG: '0',
    });
    await post(api, '/events', EVENT);
    await collector.until(() => collector.points('http.server.request.duration').length > 0);
    await sleep(500);

    expect(collector.spans()).toEqual([]);
    expect(collector.points('http.server.request.duration')).not.toEqual([]);
  });

  it('works with no collector listening', async () => {
    const api = await start(mongoUri(mongo), {
      ...fast(),
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${String(await freePort())}`,
    });

    const response = await post(api, '/events', EVENT);
    await sleep(300);

    expect(response.status).toBe(201);
    expect(api.lines().find((line) => line.route === '/events')).toMatchObject({ status: 201 });
  });
});
