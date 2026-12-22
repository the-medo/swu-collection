import { expect, test } from 'bun:test';
import { countdownMs, maintenanceWindow, waitForDeadline } from './deploymentGate.ts';

const start = 1_800_000_000_000;
const deadline = start + countdownMs;
test('pause is immediate at zero and expires ten minutes after announcement', () => {
  expect(maintenanceWindow(deadline, start)?.paused).toBe(false);
  expect(maintenanceWindow(deadline, deadline - 1)?.paused).toBe(false);
  expect(maintenanceWindow(deadline, deadline)?.paused).toBe(true);
  expect(maintenanceWindow(deadline, start + 599_999)?.paused).toBe(true);
  expect(maintenanceWindow(deadline, start + 600_000)).toBeUndefined();
});

test('start waits only for remaining build time and notices cancellation', async () => {
  async function elapsed(build: number, read: (ms: number) => number) {
    let ms = 0;
    await waitForDeadline(
      async () => read(ms),
      async duration => {
        ms += duration;
      },
      () => start + build + ms,
    );
    return ms;
  }
  expect(await elapsed(104_372, () => deadline)).toBe(75_628);
  expect(await elapsed(0, () => deadline)).toBe(180_000);
  expect(await elapsed(196_000, () => deadline)).toBe(0);
  expect(await elapsed(60_000, ms => (ms < 1500 ? deadline : 0))).toBe(2000);
  for (const bad of [0, NaN, Infinity, deadline + 60_000])
    expect(await elapsed(0, () => bad)).toBe(0);
  await expect(elapsed(0, ms => deadline + ms)).rejects.toThrow('kept moving');
});
