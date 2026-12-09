import type { Log } from '@seat/infra';

/** One JSON object per line on stdout, as the API does, for Loki. */
export const jsonLog: Log = (level, message, fields = {}) => {
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), level, context: 'worker', message, ...fields })}\n`,
  );
};
