// bun --env-file=.env.worktree frontend/tests/missing-deck-edit.browser.ts
import { chromium, expect } from 'playwright/test';

const origin = process.env.BETTER_AUTH_URL;
if (!origin) throw new Error('Provide the development frontend origin in BETTER_AUTH_URL.');

const deckId = crypto.randomUUID();
const detailPath = `/api/deck/${deckId}`;
const cardsPath = `${detailPath}/card`;
const browser = await chromium.launch();
try {
  for (const search of ['', '?deckbuilder=true']) {
    const page = await browser.newPage();
    const requests: string[] = [];
    await page.route(
      url => url.pathname === detailPath || url.pathname === cardsPath,
      route => {
        requests.push(new URL(route.request().url()).pathname);
        return route.fulfill({ status: 404, json: { message: 'Deck not found' } });
      },
    );

    await page.goto(`${origin}/decks/${deckId}/edit${search}`, { waitUntil: 'domcontentloaded' });
    const error = page.getByRole('heading', { name: 'Deck not found', exact: true });
    await expect(error).toBeVisible({ timeout: 20_000 });
    // The error can appear briefly before a remounted editor starts the next request.
    await page.waitForTimeout(1000);
    expect(requests).toEqual([detailPath]);
    await expect(error).toBeVisible();
    await page.close();
  }
} finally {
  await browser.close();
}
