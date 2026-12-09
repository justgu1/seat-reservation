import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// Runs the compiled process, as the container does; `npm test` builds it first.
const MAIN = join(__dirname, '../dist/main.js');

function boot(env: Record<string, string>) {
  return spawnSync(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
}

describe('boot with invalid configuration', () => {
  it.each([
    ['MONGODB_URI is missing', {}, 'MONGODB_URI'],
    ['MONGODB_URI is not a MongoDB URI', { MONGODB_URI: 'http://mongo' }, 'MONGODB_URI'],
    ['MONGODB_URI names no database', { MONGODB_URI: 'mongodb://mongo' }, 'MONGODB_URI'],
    ['PORT is not a port', { MONGODB_URI: 'mongodb://mongo/db', PORT: 'abc' }, 'PORT'],
  ])('refuses to start when %s', (_case, env, variable) => {
    const result = boot(env);

    expect({ status: result.status, signal: result.signal, stderr: result.stderr }).toEqual({
      status: 1,
      signal: null,
      stderr: expect.stringContaining(variable) as string,
    });
  });
});
