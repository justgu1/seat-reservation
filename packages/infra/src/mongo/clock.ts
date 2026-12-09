import type { Clock } from '@seat/core';

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
