import { createServer, type Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

type Attributes = Record<string, unknown>;
interface KeyValue {
  key: string;
  value: Record<string, unknown>;
}

export interface Span {
  name: string;
  traceId: string;
  spanId: string;
  /** Empty on a root span. */
  parentSpanId: string;
  links: { traceId: string; spanId: string }[];
  attributes: Attributes;
}
export interface Point {
  attributes: Attributes;
  /** The sum or gauge value, or the number of measurements of a histogram. */
  value: number;
}
export interface LogRecord {
  traceId: string;
  spanId: string;
  body: unknown;
  attributes: Attributes;
}

function plain(list: KeyValue[] | undefined): Attributes {
  return Object.fromEntries(
    (list ?? []).map(({ key, value }) => [key, Object.values(value)[0]] as const),
  );
}

type Json = Record<string, unknown>;
const items = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);

/**
 * An OTLP/HTTP (JSON) endpoint that only records what the application sends, in place of the
 * Collector: what the process exports is observed from outside.
 */
export class FakeCollector {
  private readonly bodies: Record<'traces' | 'metrics' | 'logs', Json[]> = {
    traces: [],
    metrics: [],
    logs: [],
  };

  private constructor(
    private readonly server: Server,
    readonly url: string,
  ) {}

  static async start(): Promise<FakeCollector> {
    const holder: { collector?: FakeCollector } = {};
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const signal = /^\/v1\/(traces|metrics|logs)$/.exec(request.url ?? '')?.[1] as
          'traces' | 'metrics' | 'logs' | undefined;
        if (signal) {
          holder.collector?.bodies[signal].push(
            JSON.parse(Buffer.concat(chunks).toString('utf8')) as Json,
          );
        }
        response.setHeader('content-type', 'application/json').end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    holder.collector = new FakeCollector(server, `http://127.0.0.1:${String(port)}`);
    return holder.collector;
  }

  spans(): Span[] {
    return this.bodies.traces
      .flatMap((body) => items(body.resourceSpans))
      .flatMap((resource) => items(resource.scopeSpans))
      .flatMap((scope) => items(scope.spans))
      .map((span) => ({
        name: span.name as string,
        traceId: span.traceId as string,
        spanId: span.spanId as string,
        parentSpanId: (span.parentSpanId as string | undefined) ?? '',
        links: items(span.links).map((link) => ({
          traceId: link.traceId as string,
          spanId: link.spanId as string,
        })),
        attributes: plain(span.attributes as KeyValue[]),
      }));
  }

  /** The data points of the metric, whatever its instrument. */
  points(metric: string): Point[] {
    return this.bodies.metrics
      .flatMap((body) => items(body.resourceMetrics))
      .flatMap((resource) => items(resource.scopeMetrics))
      .flatMap((scope) => items(scope.metrics))
      .filter((candidate) => candidate.name === metric)
      .flatMap((candidate) =>
        ['histogram', 'exponentialHistogram', 'sum', 'gauge'].flatMap((kind) =>
          items((candidate[kind] as Json | undefined)?.dataPoints),
        ),
      )
      .map((point) => ({
        attributes: plain(point.attributes as KeyValue[]),
        value: Number(point.asInt ?? point.asDouble ?? point.count),
      }));
  }

  /** The latest value of the metric for exactly these labels (exports are cumulative). */
  value(metric: string, attributes: Attributes = {}): number | undefined {
    const key = (labels: Attributes) => JSON.stringify(Object.entries(labels).sort());
    return this.points(metric)
      .filter((point) => key(point.attributes) === key(attributes))
      .at(-1)?.value;
  }

  metricNames(): string[] {
    return this.bodies.metrics
      .flatMap((body) => items(body.resourceMetrics))
      .flatMap((resource) => items(resource.scopeMetrics))
      .flatMap((scope) => items(scope.metrics))
      .map((metric) => metric.name as string);
  }

  logs(): LogRecord[] {
    return this.bodies.logs
      .flatMap((body) => items(body.resourceLogs))
      .flatMap((resource) => items(resource.scopeLogs))
      .flatMap((scope) => items(scope.logRecords))
      .map((record) => ({
        traceId: record.traceId as string,
        spanId: record.spanId as string,
        body: Object.values((record.body ?? {}) as Json)[0],
        attributes: plain(record.attributes as KeyValue[]),
      }));
  }

  /** Polls until `check` holds, so that the batches of the exporters have time to arrive. */
  async until(check: () => boolean, timeoutMs = 10_000): Promise<void> {
    for (let waited = 0; !check() && waited < timeoutMs; waited += 100) await sleep(100);
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server.close(resolve));
  }
}
