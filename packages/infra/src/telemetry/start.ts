import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { AmqplibInstrumentation } from '@opentelemetry/instrumentation-amqplib';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { MongoDBInstrumentation } from '@opentelemetry/instrumentation-mongodb';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { startNodeSdk } from '@opentelemetry/sdk-node';

export interface Telemetry {
  /** Flushes what is buffered; gives up after `timeoutMs`, so a dead Collector cannot hold the exit. */
  shutdown: (timeoutMs?: number) => Promise<void>;
}

const HEALTH = /^\/health(\/|\?|$)/;

/**
 * Starts OpenTelemetry. It must run before anything that loads `http`, `express`, `pino`, `mongodb` or
 * `amqplib`, which
 * is why it lives apart from the rest of the infrastructure: importing the barrel first would
 * load them unpatched.
 *
 * Exports only OTLP, to the Collector. Where it listens, the protocol, the sampler and the
 * intervals come from the standard `OTEL_*` variables, and `OTEL_SDK_DISABLED=true` turns it all
 * off. With no Collector listening the exporters fail quietly and the process is unaffected.
 */
export function startTelemetry(serviceName: string): Telemetry {
  const sdk = startNodeSdk({
    // The replica: the container's hostname tells the instances of a service apart.
    resourceAttributes: { 'service.name': serviceName, 'service.instance.id': hostname() },
    instrumentations: [
      // Health checks are noise in every signal: neither spans nor metrics.
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => HEALTH.test(request.url ?? ''),
      }),
      new ExpressInstrumentation(),
      new PinoInstrumentation(),
      // Only inside a span: the polling of an idle relay or sweep makes none.
      new MongoDBInstrumentation(),
      new AmqplibInstrumentation(),
    ],
  });

  return {
    shutdown: async (timeoutMs = 2000) => {
      await Promise.race([sdk.shutdown().catch(() => undefined), sleep(timeoutMs)]);
    },
  };
}
