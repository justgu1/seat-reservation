import { createLogger, logWith } from '@seat/infra';

export const log = logWith(createLogger('worker'));
