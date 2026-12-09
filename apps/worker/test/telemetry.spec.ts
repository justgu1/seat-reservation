import type { Span } from '../../api/test/support/fake-collector';
import { useProcesses } from './support/harness';
import { kill } from './support/processes';
import { eventually } from './support/stack';

/** The names of a span and of its ancestors, up to the root of the trace. */
function lineage(spans: Span[], span: Span): string[] {
  const parent = spans.find((candidate) => candidate.spanId === span.parentSpanId);
  return [span.name, ...(parent ? lineage(spans, parent) : [])];
}

describe('the telemetry of a reservation, from the request to the result', () => {
  const { rabbit, collector, start, post, reserve, statusOf, brokerProxy } = useProcesses();

  // The express layers carry the route too: the request span is the one with the method.
  const requestSpan = () =>
    collector()
      .spans()
      .find(
        (s) =>
          s.attributes['http.request.method'] &&
          s.attributes['http.route'] === '/events/:eventId/reservations',
      );
  const stateLines = (reservationId: string) =>
    collector()
      .logs()
      .filter((log) => log.body === 'reservation state changed')
      .filter((log) => log.attributes.reservationId === reservationId);
  const cancelled = (reason: string) => collector().value('reservations.cancelled', { reason });

  it('is one trace: request, outbox, queue, worker and retries', async () => {
    const api = await start('api');
    await start('worker', { PAYMENT_TRANSIENT_ERROR_RATE: '1' });
    const { reservationId } = await reserve(api);
    expect(await statusOf(api, reservationId)).toBe('CANCELLED');

    const named = (name: string) =>
      collector()
        .spans()
        .filter((span) => span.name === name);
    // The first delivery and two retries.
    await collector().until(() => named('payment process').length >= 3);

    const spans = collector().spans();
    const request = requestSpan();
    const inTrace = spans.filter((span) => span.traceId === request?.traceId);
    const count = (name: string) => inTrace.filter((span) => span.name === name).length;
    expect({
      outboxWait: count('outbox wait'),
      relay: count('outbox relay'),
      queueWait: count('queue wait'),
      consume: count('payment process'),
    }).toEqual({ outboxWait: 1, relay: 1, queueWait: 3, consume: 3 });

    // Every one of them descends from the request.
    for (const span of inTrace) {
      expect(lineage(inTrace, span).at(-1)).toBe(request?.name);
    }
    expect(JSON.stringify(spans)).not.toContain('guest:guest');

    // The state changes are logged on the same trace, and the metrics say why it ended.
    await collector().until(
      () => stateLines(reservationId).length >= 2 && cancelled('RETRIES_EXHAUSTED') === 1,
    );
    const [created, ended] = stateLines(reservationId);
    expect(created).toMatchObject({
      traceId: request?.traceId,
      attributes: { status: 'PENDING', attempts: 0, ageMs: 0 },
    });
    expect(ended).toMatchObject({
      traceId: request?.traceId,
      attributes: { status: 'CANCELLED', reason: 'RETRIES_EXHAUSTED', attempts: 3 },
    });
    expect(Number(ended?.attributes.ageMs)).toBeGreaterThanOrEqual(300);
    expect(collector().value('payment.attempts', { result: 'transient_failure' })).toBe(3);
    expect(cancelled('RETRIES_EXHAUSTED')).toBe(1);
  }, 60_000);

  it('counts what was committed: creations, replays, confirmations and errors, with no ids', async () => {
    const api = await start('api');
    await start('worker');
    const { path, key, reservationId } = await reserve(api);
    expect(await statusOf(api, reservationId)).toBe('CONFIRMED');
    // The same key again, and another one for a seat that is taken.
    expect((await post(api, path, { seatIds: ['A1'] }, key)).status).toBe(201);
    expect((await post(api, path, { seatIds: ['A1'] }, crypto.randomUUID())).status).toBe(409);

    await collector().until(
      () =>
        collector().value('reservations.idempotent_replays') === 1 &&
        collector().value('reservations.confirmed') === 1 &&
        collector().points('api.errors').length > 0,
    );
    expect({
      created: collector().value('reservations.created'),
      confirmed: collector().value('reservations.confirmed'),
      confirmations: collector().value('reservations.confirmation.duration'),
      replays: collector().value('reservations.idempotent_replays'),
      approved: collector().value('payment.attempts', { result: 'approved' }),
    }).toEqual({ created: 1, confirmed: 1, confirmations: 1, replays: 1, approved: 1 });
    const labels = collector()
      .metricNames()
      .filter((name) => /^(reservations|payment|outbox|api)\./.test(name))
      .flatMap((name) => collector().points(name))
      .flatMap((point) => Object.keys(point.attributes));
    expect(new Set(labels)).toEqual(new Set(['result', 'code', 'http.route']));
  }, 60_000);

  it('traces an expiration on its own, linked to the request, and counts a late approval', async () => {
    const api = await start('api', { HOLD_TTL_SECONDS: '1' });
    await start('worker', {
      PAYMENT_MIN_LATENCY_MS: '2500',
      PAYMENT_MAX_LATENCY_MS: '2500',
      EXPIRATION_INTERVAL_MS: '100',
    });
    const { reservationId } = await reserve(api);
    expect(await statusOf(api, reservationId)).toBe('CANCELLED');
    await collector().until(
      () =>
        collector().value('payment.approvals.discarded') === 1 &&
        stateLines(reservationId).length >= 2,
    );

    const request = requestSpan();
    const expiration = collector()
      .spans()
      .filter((span) => span.name === 'hold expiration');
    expect(expiration).toHaveLength(1);
    expect(expiration[0]?.parentSpanId).toBe('');
    expect(expiration[0]?.traceId).not.toBe(request?.traceId);
    expect(expiration[0]?.links.map((link) => link.traceId)).toEqual([request?.traceId]);
    expect(stateLines(reservationId)[1]).toMatchObject({
      traceId: expiration[0]?.traceId,
      attributes: { status: 'CANCELLED', reason: 'HOLD_EXPIRED', attempts: 1 },
    });
    expect(cancelled('HOLD_EXPIRED')).toBe(1);
    expect(collector().value('payment.approvals.discarded')).toBe(1);
  }, 60_000);

  const spansOfRequest = (name: string) =>
    collector()
      .spans()
      .filter((span) => span.name === name && span.traceId === requestSpan()?.traceId);

  it('traces the waits once, whatever the broker outage and the redeliveries', async () => {
    const api = await start('api');
    const broker = await brokerProxy();
    const slow = await start('worker', {
      RABBITMQ_URL: broker.url,
      PAYMENT_MIN_LATENCY_MS: '30000',
      PAYMENT_MAX_LATENCY_MS: '30000',
    });
    await eventually(
      async () => (await fetch(`${slow.base}/health/ready`)).status,
      (status) => status === 200,
    );
    broker.down();
    const { reservationId } = await reserve(api);
    // Many failed relay steps.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    broker.up();
    await collector().until(() => spansOfRequest('queue wait').length > 0, 20_000);

    // The worker dies in the middle of the payment: the message is delivered again.
    await kill(slow);
    await start('worker');
    expect(await statusOf(api, reservationId)).toBe('CONFIRMED');
    await collector().until(() => spansOfRequest('payment process').length > 0);
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect({
      outboxWait: spansOfRequest('outbox wait').length,
      relay: spansOfRequest('outbox relay').length,
      queueWait: spansOfRequest('queue wait').length,
    }).toEqual({ outboxWait: 1, relay: 1, queueWait: 1 });
  }, 60_000);

  it('traces nothing of the publishes the broker refuses', async () => {
    const ctl = async (...args: string[]) => {
      const { exitCode, output } = await rabbit().exec(['rabbitmqctl', ...args]);
      if (exitCode !== 0) throw new Error(output);
    };
    const api = await start('api');
    await start('worker');
    // A queue that takes nothing and says so: every publish to it is nacked.
    const full = '{"max-length":0,"overflow":"reject-publish"}';
    await ctl('set_policy', 'full', '^payment$', full, '--apply-to', 'queues');
    const { reservationId } = await reserve(api).finally(() =>
      new Promise((resolve) => setTimeout(resolve, 1500)).then(() => ctl('clear_policy', 'full')),
    );
    expect(await statusOf(api, reservationId)).toBe('CONFIRMED');
    await collector().until(() => spansOfRequest('payment process').length > 0);
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect({
      outboxWait: spansOfRequest('outbox wait').length,
      relay: spansOfRequest('outbox relay').length,
      publishes: spansOfRequest('publish <default>').length,
    }).toEqual({ outboxWait: 1, relay: 1, publishes: 0 });
  }, 60_000);

  it('reports the outbox backlog while the broker is away', async () => {
    const api = await start('api');
    const { reservationId } = await reserve(api);
    // Nothing listens there: the worker keeps trying to connect and publishes nothing.
    const unready = await start('worker', { RABBITMQ_URL: 'amqp://127.0.0.1:1' });

    await collector().until(
      () =>
        (collector().value('outbox.pending') ?? 0) >= 1 &&
        (collector().value('outbox.oldest_pending.age') ?? 0) > 0,
    );
    expect(collector().value('outbox.pending')).toBeGreaterThanOrEqual(1);
    expect(collector().value('outbox.oldest_pending.age')).toBeGreaterThan(0);

    // Left for no other test to publish.
    await kill(unready);
    await start('worker');
    expect(await statusOf(api, reservationId)).toBe('CONFIRMED');
  }, 60_000);
});
