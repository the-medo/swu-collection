// CARD_LIST_CACHE_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/card-list-cache.browser.ts
import { chromium, expect } from 'playwright/test';
import { officialCardListAsset } from '../../server/lib/cards/officialCardList.ts';
import { cardList } from '../../server/db/lists.ts';

const origin = process.env.BETTER_AUTH_URL!;
if (
  process.env.CARD_LIST_CACHE_BROWSER_TEST !== '1' ||
  !(
    ['127.0.0.1', 'localhost'].includes(new URL(origin).hostname) ||
    new URL(origin).hostname.endsWith('.ts.net')
  )
)
  throw new Error('Use an isolated development worktree with Vite.');

const browser = await chromium.launch();
const page = await browser.newPage();
const postUrl = origin + '/api/cards';
const assetUrl = postUrl + '/official/' + officialCardListAsset.file;
const requests: string[] = [];
page.on('request', request => {
  if ([postUrl, assetUrl].includes(request.url())) requests.push(request.method());
});

// Load the real Vite module and shared Dexie instance without unrelated page requests.
async function load() {
  requests.length = 0;
  const result = await page.evaluate(async () => {
    const path = '/src/api/lists/loadCardList.ts';
    const { loadCardList } = await import(path);
    const { official, preview, karabastUnimplemented } = await loadCardList();
    return {
      count: Object.keys(official).length,
      preview: Object.keys(preview ?? {}),
      flagged: Object.keys(karabastUnimplemented),
    };
  });
  expect(result.count).toBe(Object.keys(cardList).length);
  return result;
}

async function clearCache() {
  await page.evaluate(async () => {
    const path = '/src/dexie/db.ts';
    await (await import(path)).db.cardListCache.clear();
  });
}

try {
  await page.route(origin + '/test-catalog', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script type="module" src="/@vite/client"></script>',
    }),
  );
  await page.goto(origin + '/test-catalog');
  // A slow asset must not delay the live check. The public request omits cookies.
  await page.context().addCookies([{ name: 'catalog-test', value: 'private', url: origin }]);
  const coldResponse = page.waitForResponse(postUrl, { timeout: 10_000 });
  const assetRequest = page.waitForRequest(assetUrl);
  await page.route(assetUrl, async route => {
    await coldResponse;
    await route.continue();
  });
  const first = await load();
  await page.unroute(assetUrl);
  expect(await (await assetRequest).headerValue('cookie')).toBeNull();
  expect(requests.sort()).toEqual(['GET', 'POST']);
  const cold = await coldResponse;
  expect(cold.headers()['cache-control']).toBe('no-store');
  expect((await cold.json()).official).toEqual({
    lastUpdated: officialCardListAsset.version,
    needsUpdate: false,
  });

  const warmResponse = page.waitForResponse(postUrl);
  expect(await load()).toEqual(first);
  expect(requests).toEqual(['POST']);
  expect((await (await warmResponse).json()).preview.needsUpdate).toBe(false);

  await page.route(postUrl, route =>
    route.fulfill({
      json: {
        official: { lastUpdated: officialCardListAsset.version, needsUpdate: false },
        preview: {
          lastUpdated: '2026-01-01T00:00:00.000Z',
          needsUpdate: true,
          cards: { example: {} },
        },
        karabast_unimplemented: { 'storm-raider': true },
      },
    }),
  );
  expect(await load()).toMatchObject({ preview: ['example'], flagged: ['storm-raider'] });
  expect(requests).toEqual(['POST']);
  await page.unroute(postUrl);
  await page.route(postUrl, route => route.abort());
  expect((await load()).preview).toEqual(['example']);
  expect(requests).toEqual(['POST']);
  await page.unroute(postUrl);

  // A version without the corresponding payload must not suppress the download.
  await page.evaluate(async () => {
    const path = '/src/dexie/db.ts';
    const { db } = await import(path);
    await db.cardListCache.delete('official-card-list');
    await db.cardListCache.delete('preview-card-list');
  });
  expect(await load()).toEqual(first);
  expect(requests.sort()).toEqual(['GET', 'POST']);

  // The browser's integrity check must reject a 200 response with the wrong bytes.
  await clearCache();
  await page.route(assetUrl, route => route.fulfill({ json: { bad: {} } }));
  expect(await load()).toEqual(first);
  expect(requests.sort()).toEqual(['GET', 'POST', 'POST']);
  await page.unroute(assetUrl);
  expect(await load()).toEqual(first);
  expect(requests).toEqual(['POST']);

  // During a rolling deploy the live POST takes priority over an old bundle's asset.
  await clearCache();
  await page.route(postUrl, route =>
    route.fulfill({
      json: {
        official: { lastUpdated: 'other-build', needsUpdate: true, cards: cardList },
        preview: { lastUpdated: 'other-preview', needsUpdate: true, cards: {} },
        karabast_unimplemented: {},
      },
    }),
  );
  await load();
  expect(
    await page.evaluate(async () => {
      const path = '/src/dexie/cardList.ts';
      return (await import(path)).getOfficialCardListVersion();
    }),
  ).toBe('other-build');
  await page.unroute(postUrl);
  expect(await load()).toEqual(first);
  expect(requests.sort()).toEqual(['GET', 'POST']);
  console.log('Card list browser checks passed.');
} finally {
  await browser.close();
}
