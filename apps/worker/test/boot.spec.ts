import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// Runs the compiled process, as the container does; `npm test` builds it first.
const MAIN = join(__dirname, '../dist/main.js');
const VALID = { MONGODB_URI: 'mongodb://mongo/db', RABBITMQ_URL: 'amqp://rabbitmq' };

function boot(env: Record<string, string>) {
  return spawnSync(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
}

describe('worker boot with invalid configuration', () => {
  it.each([
    ['MONGODB_URI is missing', { RABBITMQ_URL: VALID.RABBITMQ_URL }, 'MONGODB_URI'],
    ['RABBITMQ_URL is missing', { MONGODB_URI: VALID.MONGODB_URI }, 'RABBITMQ_URL'],
    [
      'RABBITMQ_URL is not an AMQP URL',
      { ...VALID, RABBITMQ_URL: 'http://rabbitmq' },
      'RABBITMQ_URL',
    ],
    [
      'the decline rate is above 1',
      { ...VALID, PAYMENT_DECLINE_RATE: '2' },
      'PAYMENT_DECLINE_RATE',
    ],
    [
      'the minimum latency exceeds the maximum',
      { ...VALID, PAYMENT_MIN_LATENCY_MS: '900', PAYMENT_MAX_LATENCY_MS: '100' },
      'PAYMENT_MIN_LATENCY_MS',
    ],
  ])('refuses to start when %s', (_case, env, variable) => {
    const result = boot(env);

    expect({ status: result.status, signal: result.signal, stderr: result.stderr }).toEqual({
      status: 1,
      signal: null,
      stderr: expect.stringContaining(variable) as string,
    });
  });
});
