// Run after bun run --cwd frontend build. Serve the built app in Playwright with no live API.
import { chromium, expect as baseExpect } from 'playwright/test';
import { resolve } from 'node:path';
import { isMcpGuidePath, renderMcpGuidePage } from '../../server/lib/utils/mcpGuidePage.ts';
import { mcpGuide } from '../../shared/mcp/publicGuide.ts';

const expect = baseExpect.configure({ timeout: 10_000 });
const origin = 'https://swubase.com';
const dist = resolve(import.meta.dir, '../dist');
const shell = await Bun.file(resolve(dist, 'index.html')).text();
const browser = await chromium.launch();
const context = await browser.newContext({
  serviceWorkers: 'block',
  viewport: { width: 375, height: 720 },
  permissions: ['clipboard-read', 'clipboard-write'],
});
const errors: string[] = [];
let failDirectory = false;
let live = false;
const snapshot = await Bun.file(resolve(dist, '.' + mcpGuide.directoryPath)).json();
await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.href === mcpGuide.serverDirectory) {
    if (!live) return route.abort();
    expect(route.request().headers().cookie).toBeUndefined();
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({
      headers: { 'access-control-allow-origin': origin },
      json: snapshot.filter((tool: { name: string }) => tool.name !== 'analyze_replay'),
    });
  }
  if (url.origin !== origin) return route.abort();
  const path = url.pathname;
  if (path === '/api/auth/get-session') return route.fulfill({ json: null });
  if (path === '/api/cards') {
    return route.fulfill({
      json: {
        official: { needsUpdate: false },
        preview: { needsUpdate: false },
        karabast_unimplemented: {},
      },
    });
  }
  if (path.startsWith('/api/')) return route.fulfill({ json: {} });
  if (path === mcpGuide.directoryPath && failDirectory) return route.fulfill({ status: 503 });
  if (path.includes('.')) {
    const file = resolve(dist, '.' + path);
    if (!file.startsWith(dist + '/')) return route.abort();
    return route.fulfill({ path: file });
  }
  return route.fulfill({
    contentType: 'text/html',
    body: isMcpGuidePath(path) ? await renderMcpGuidePage(shell) : shell,
  });
});
await context.addInitScript(() => localStorage.setItem('cookie-consent', 'true'));
const page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
const sections = page.getByRole('navigation', { name: 'MCP sections' });
const section = (name: string) => sections.getByRole('link', { name, exact: false });
const button = (name: string) => page.getByRole('button', { name, exact: true });
try {
  await page.goto(origin + '/developers');
  const footer = page.locator('footer');
  await expect(footer.locator('a[href="/developers"] + a')).toHaveAttribute('href', '/mcp');
  await footer.getByRole('link', { name: 'MCP', exact: true }).click();
  await expect(page.getByRole('heading', { name: /SWU\s?BASE MCP/i })).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('heading', { name: 'What is MCP?' })).toBeVisible();
  await expect(sections.locator('[aria-current="page"]')).toHaveCount(1);
  await button('Connect').click();
  await page.getByRole('tab', { name: 'JSON' }).click();
  await button('Copy JSON').click();
  await expect(button('Copied')).toBeVisible();
  const config = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(config).mcpServers.swubase.url).toBe(mcpGuide.endpoint);
  await page.keyboard.press('Escape');
  await expect(button('Connect')).toBeFocused();
  await button('Permissions').click();
  await expect(page.getByRole('dialog')).toContainText('invalid_scope');
  await expect(page.getByRole('dialog')).toContainText('add the server again');
  await page.keyboard.press('Escape');
  await expect(button('Permissions')).toBeFocused();

  await section('Examples').click();
  await expect(page.getByText('Disruptive Burst', { exact: true })).toBeVisible();
  await expect(sections.locator('[aria-current="page"]')).toHaveCount(1);
  await button('Copy prompt').click();
  await expect(button('Copied')).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('Vader and Boba Fett pilots');
  expect(prompt).toContain('winning Lando lists');
  await button('search_tournament_decks').click();
  await expect(page.getByRole('dialog')).toContainText('tournaments:read');
  await page.keyboard.press('Escape');
  await button('get_deck').click();
  await expect(page.getByRole('dialog')).toContainText('decks:read');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: /Finish a deck/ }).click();
  await expect(button('Copy trade list')).toBeVisible();
  await page.reload();
  await expect(button('Copy trade list')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Disruptive Burst', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: /Review a loss/ }).click();
  await expect(button('Copy prompt')).toBeVisible();
  await button('analyze_replay').click();
  await expect(page.getByRole('dialog')).toContainText('replays:read');
  await page.keyboard.press('Escape');
  await section('Your project').click();
  await expect(page.getByRole('link', { name: /Setup and offline examples/ })).toHaveAttribute(
    'href',
    mcpGuide.workspacePath,
  );
  const starter = page.waitForEvent('download');
  await page.getByRole('link', { name: /Download starter/ }).click();
  expect((await starter).suggestedFilename()).toBe('swu.mjs');
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Get project rules' }).click();
  expect((await download).suggestedFilename()).toBe('AGENTS.md');
  await button('Run sample sync').click();
  await expect(page.getByText('Unchanged', { exact: true })).toHaveCount(3);

  await page.setViewportSize({ width: 375, height: 812 });
  failDirectory = true;
  await page.goto(origin + '/mcp?mcpTab=tools');
  await expect(button('Try again')).toBeVisible();
  failDirectory = false;
  await button('Try again').click();
  await page.getByRole('button', { name: /^Tournaments/ }).click();
  await expect(page.getByRole('button', { name: /^search_tournament_decks/ })).toBeVisible();
  await page.getByRole('button', { name: /^Replays/ }).click();
  await expect(page.getByRole('button', { name: /^analyze_replay/ })).toBeVisible();
  await page.getByRole('button', { name: /^All tools/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search tools' });
  await search.fill('get_deck_missing_cards');
  await page.getByRole('button', { name: /^get_deck_missing_cards/ }).click();
  await expect(page.getByRole('region', { name: 'Tool details' })).toContainText(
    'collections:read',
  );
  await button('Back to tools').click();
  await expect(search).toHaveValue('get_deck_missing_cards');
  await button('Write').click();
  await button('Clear filters').click();
  await expect(search).toHaveValue('');
  expect(
    await page
      .locator('main')
      .first()
      .evaluate(element => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await section('Overview').click();
  await expect(page).toHaveURL(origin + '/mcp');
  live = true;
  await page.goto(origin + '/mcp?mcpTab=tools');
  await expect(page.getByText(/^Live directory/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Tools JSON/ })).toHaveAttribute(
    'href',
    mcpGuide.serverDirectory,
  );
  await section('Examples').click();
  await expect(page.getByRole('link', { name: /Review a loss/ })).toHaveCount(0);
  await expect(button('search_tournament_decks')).toBeVisible();
  expect(errors).toEqual([]);
  console.log('SWUBase MCP guide browser checks passed.');
} catch (error) {
  if (errors.length) console.error(errors);
  throw error;
} finally {
  await browser.close();
}
