// bun --env-file=.env --env-file=.env.worktree frontend/tests/canvas.touch.browser.ts
import { chromium, expect } from 'playwright/test';

const origin = new URL(process.env.BETTER_AUTH_URL!);
if (!['localhost', '127.0.0.1'].includes(origin.hostname) && !origin.hostname.endsWith('.ts.net'))
  throw Error('Use the private worktree origin.');

type Finger = { x: number; y: number; id: number };
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});
const button = (name: string) => page.getByRole('button', { name, exact: true });
const stage = page.getByRole('region', { name: 'Canvas stage' });
const art = stage.locator('svg[role=group]');
const cards = stage.locator('[data-kind=card]');
const rect = async (target = art) => (await target.boundingBox())!;
const cdp = await page.context().newCDPSession(page);
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
async function touch(
  type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
  ...touchPoints: Finger[]
) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await page.evaluate(
    () =>
      new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

try {
  await page.addLocatorHandler(button('Dismiss'), () => button('Dismiss').tap());
  await page.goto(new URL('/canvas/preview', origin).href);
  await expect(cards).toHaveCount(8, { timeout: 30000 });
  await expect(art).toHaveCSS('width', '370px');
  const start = await rect();
  const top = Math.round((await rect(stage)).y);
  const a = { x: 90, y: top + 110, id: 1 },
    b = { x: 190, y: top + 110, id: 2 };
  await touch('touchStart', a, b);
  await touch('touchMove', { ...a, x: 60, y: a.y + 30 }, { ...b, x: 260, y: b.y + 30 });
  await touch('touchEnd');
  const zoomed = await rect();
  // Midpoint moved by (20, 30) while distance doubled. Check the same point on the page.
  expect(zoomed.width).toBeCloseTo(start.width * 2, 0);
  expect(zoomed.x + (140 - start.x) * 2).toBeCloseTo(160, 0);
  expect(zoomed.y + (a.y - start.y) * 2).toBeCloseTo(a.y + 30, 0);
  await expect(button('200%')).toBeVisible();
  await button('Fit to window').tap();
  await touch('touchStart', a);
  await touch('touchMove', { ...a, x: a.x + 65, y: a.y + 35 });
  await touch('touchEnd');
  const panned = await rect();
  expect(panned.x - start.x).toBeCloseTo(65, 0);
  expect(panned.y - start.y).toBeCloseTo(35, 0);
  await expect(button('Undo')).toBeDisabled();
  await button('Fit to window').tap();
  await expect.poll(async () => (await rect()).x).toBeCloseTo(start.x, 0);
  const leader = cards.first();
  const original = await rect(leader);
  const onLeader = {
    id: 1,
    x: Math.round(original.x + original.width / 2),
    y: Math.round(original.y + original.height / 2),
  };
  const second = { id: 2, x: onLeader.x + 145, y: onLeader.y };
  // Interrupt a card drag with a second finger, then pan both together.
  await touch('touchStart', onLeader);
  const partial = { ...onLeader, x: onLeader.x + 14 };
  await touch('touchMove', partial);
  expect((await rect(leader)).x - original.x).toBeCloseTo(14, 0);
  await touch('touchStart', partial, second);
  const translate = (finger: Finger) => ({ ...finger, x: finger.x + 36, y: finger.y - 48 });
  await touch('touchMove', translate(partial), translate(second));
  const translated = await rect();
  expect(translated.x - start.x).toBeCloseTo(36, 0);
  expect(translated.y - start.y).toBeCloseTo(-48, 0);
  expect(translated.width).toBeCloseTo(start.width, 0);
  // Lift the first finger over a card. The second keeps panning from the
  // current view, without selecting or moving whatever lies underneath it.
  await touch('touchEnd', translate(partial));
  await touch('touchMove', { ...translate(second), x: translate(second).x + 24 });
  await touch('touchEnd');
  const continued = await rect();
  expect(continued.x - translated.x).toBeCloseTo(24, 0);
  expect(continued.width).toBeCloseTo(translated.width, 0);
  await expect(stage.locator('[data-handle]')).toHaveCount(0);
  await expect(button('Undo')).toBeDisabled();
  await button('Fit to window').tap();
  expect((await rect(leader)).x).toBeCloseTo(original.x, 0);

  // Selection survives a pinch starting on a resize handle.
  await leader.tap();
  const handle = stage.locator('[data-handle=se]');
  const corner = await rect(handle);
  const grip = {
    x: Math.round(corner.x + corner.width / 2),
    y: Math.round(corner.y + corner.height / 2),
    id: 1,
  };
  const other = { x: grip.x + 120, y: grip.y, id: 2 };
  await touch('touchStart', grip, other);
  await touch('touchMove', { ...grip, x: grip.x + 40 }, { ...other, x: other.x - 40 });
  await touch('touchEnd');
  await expect(button('50%')).toBeVisible();
  await expect(handle).toBeVisible();
  await button('50%').tap();
  expect((await rect(leader)).width).toBeCloseTo(original.width, 0);
  await expect(button('Undo')).toBeDisabled();
  await page.touchscreen.tap(a.x, a.y);
  await expect(handle).toHaveCount(0);

  // Cancellation releases both contacts. A subsequent one-finger drag edits the card.
  await touch('touchStart', a, b);
  await touch('touchCancel');
  await touch('touchStart', onLeader);
  await touch('touchMove', { ...onLeader, x: onLeader.x + 25 });
  await touch('touchEnd');
  expect((await rect(leader)).x - original.x).toBeCloseTo(25, 0);
  await button('Undo').tap();
  expect((await rect(leader)).x).toBeCloseTo(original.x, 0);
  await button('Multi-select').tap();
  await touch('touchStart', a);
  await touch('touchMove', { ...onLeader, x: 110, y: onLeader.y + 25 });
  await touch('touchEnd');
  await expect(handle).toBeVisible();
  expect((await rect()).x).toBeCloseTo(start.x, 0);
  await expect(button('Undo')).toBeDisabled();
  await button('Multi-select').tap();
  await page.touchscreen.tap(a.x, a.y);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect
    .poll(async () => (await rect(stage)).height - (await rect()).height)
    .toBeCloseTo(20, 0);
  const landscape = await rect();
  const c = { x: 310, y: 190, id: 1 },
    d = { x: 370, y: 190, id: 2 };
  await touch('touchStart', c, d);
  await touch('touchMove', { ...c, x: 80 }, { ...d, x: 730 });
  await touch('touchEnd');
  await expect(button('600%')).toBeVisible();
  await button('600%').tap();
  expect((await rect()).width).toBeCloseTo(landscape.width, 0);
  await expect(button('Undo')).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Show tools').tap();
  await button('Presentation').tap();
  await button('Duplicate slide').tap();
  await expect(stage.locator('[data-frame]')).toHaveCount(2);
  await button('Play slideshow').tap();
  const player = page.getByRole('dialog', { name: 'Slideshow' });
  await expect(player.getByText('1 / 2')).toBeVisible();
  await player.tap({ trial: true });
  await touch('touchStart', { x: 305, y: 400, id: 1 });
  await touch('touchMove', { x: 90, y: 400, id: 1 });
  await touch('touchEnd');
  await expect(player.getByText('2 / 2')).toBeVisible();
  await touch('touchStart', { x: 90, y: 400, id: 1 });
  await touch('touchMove', { x: 305, y: 400, id: 1 });
  await touch('touchEnd');
  await expect(player.getByText('1 / 2')).toBeVisible();
  await page.touchscreen.tap(310, 400);
  await expect(player.getByText('2 / 2')).toBeVisible();
  await page.touchscreen.tap(45, 400);
  await expect(player.getByText('1 / 2')).toBeVisible();
  await player.getByRole('button', { name: 'Close' }).tap();
  await expect(stage).toBeVisible();
  expect(errors).toEqual([]);
  console.log('Touch navigation passed');
} finally {
  await browser.close();
}
