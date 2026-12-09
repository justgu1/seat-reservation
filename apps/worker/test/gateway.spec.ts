import { setTimeout as sleep } from 'node:timers/promises';
import { useProcesses } from './support/harness';
import { kill } from './support/processes';
import { eventually } from './support/stack';

/** A gateway that has taken the charge and takes long to answer. */
const SLOW = { PAYMENT_MIN_LATENCY_MS: '30000', PAYMENT_MAX_LATENCY_MS: '30000' };

describe('a worker that dies while the gateway answers', () => {
  const { collector, start, reserve, statusOf } = useProcesses();

  it('gets the same answer on the redelivery: the charge is made once', async () => {
    const api = await start('api');
    const dying = await start('worker', SLOW);
    const { reservationId } = await reserve(api);
    // The charge is made, its answer is still on the way.
    await sleep(1500);
    await kill(dying);
    // Had it charged again, this one would be refused.
    await start('worker', { PAYMENT_DECLINE_RATE: '1' });

    expect(await statusOf(api, reservationId)).toBe('CONFIRMED');
  }, 60_000);

  it('does not lose an approval that the expiration overtook', async () => {
    const api = await start('api', { HOLD_TTL_SECONDS: '2' });
    // Its sweep expires the reservation while it still waits for the answer.
    const dying = await start('worker', { ...SLOW, EXPIRATION_INTERVAL_MS: '100' });
    const { reservationId } = await reserve(api);
    expect(await statusOf(api, reservationId)).toBe('CANCELLED');
    await kill(dying);
    await start('worker');

    const discarded = () => collector().value('payment.approvals.discarded');
    await collector().until(() => discarded() === 1);
    const warnings = await eventually(
      () => Promise.resolve(collector().logs()),
      (logs) => logs.some((log) => log.body === 'approval discarded'),
    );

    expect(discarded()).toBe(1);
    expect(warnings.find((log) => log.body === 'approval discarded')?.attributes).toMatchObject({
      reservationId,
    });
  }, 60_000);
});
