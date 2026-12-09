import { startTelemetry } from '@seat/infra/telemetry';

/** Imported first by `main.ts`: the instrumentations patch `http`, `express` and `pino` as they load. */
export const telemetry = startTelemetry('api');
