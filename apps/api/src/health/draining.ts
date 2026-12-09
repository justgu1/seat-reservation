import { Injectable, type OnModuleDestroy } from '@nestjs/common';

/** Whether the process was told to stop: from then on it is no longer ready for traffic. */
@Injectable()
export class Draining implements OnModuleDestroy {
  private active = false;

  get isDraining(): boolean {
    return this.active;
  }

  /** Runs when the application starts closing, before the HTTP server stops listening. */
  onModuleDestroy(): void {
    this.active = true;
  }
}
