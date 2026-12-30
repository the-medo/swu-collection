// Exercise the downloadable starter using a real Node process, offline Chromium
// and local fixtures only. No account or running app is needed.
import { chromium, expect } from 'playwright/test';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { sha256 } from '../../mcp/data.ts';
import { inputHash } from '../../mcp/articles/receipts.ts';
import { officialCardsRoute } from '../../server/routes/cards/official.ts';
import { officialCardListJson } from '../../server/lib/cards/officialCardList.ts';
const cwd = mkdtempSync(join(tmpdir(), 'swu-viewer-'));
const script = resolve(import.meta.dir, '../public/mcp/swu.mjs');
const service = 'https://mcp.swubase.com/mcp';
const account = 'b'.repeat(64),
  flag = '--private=' + account;
const run = (args: string[], input?: unknown) => {
  const result = Bun.spawnSync(['node', script, ...args], {
    cwd,
    stdin: Buffer.from(JSON.stringify(input ?? {})),
  });
  if (result.exitCode) throw Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
};
function sync(selection: object, rows: object[], accountKey: string | null = null, object = false) {
  const payload = JSON.stringify(
    object ? Object.fromEntries(rows.map(row => [(row as { cardId: string }).cardId, row])) : rows,
  );
  const version = sha256(payload);
  const entry = {
    selection,
    resource: service,
    key: inputHash([service, accountKey, selection]),
    accountKey,
    schemaVersion: 1,
    version,
    count: rows.length,
    bytes: Buffer.byteLength(payload),
    checksum: version,
    status: 'changed',
    asOf: new Date().toISOString(),
  };
  const pages = [];
  for (let offset = 0; offset < Math.max(1, rows.length); offset += 100) {
    const items = rows.slice(offset, offset + 100);
    pages.push({
      ...entry,
      items,
      offset,
      total: rows.length,
      pageChecksum: sha256(JSON.stringify(items)),
      nextCursor: offset + 100 < rows.length ? 'next' : null,
    });
  }
  run(['sync', '--stdin', ...(accountKey ? [flag] : [])], { entry, pages });
  return entry;
}
// Redirect only the starter's fixed origin to an isolated local server. A
// stale descriptor followed by a 404 simulates two versions during rollout.
async function checkDownloads() {
  const root = mkdtempSync(join(tmpdir(), 'swu-cold-warm-'));
  let manifests = 0,
    downloads = 0,
    compressed = false;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.headers.has('cookie') || req.headers.has('authorization'))
        return new Response('', { status: 403 });
      if (url.pathname.endsWith('/manifest.json')) manifests++;
      else if (++downloads === 1) return new Response('', { status: 404 });
      const result = await officialCardsRoute.request(
        url.pathname.slice('/api/cards/official'.length),
        { headers: req.headers },
      );
      if (result.headers.get('content-encoding') === 'gzip') compressed = true;
      return result;
    },
  });
  try {
    const prelude = `const original=globalThis.fetch;
      globalThis.fetch=(url,options)=>{
        if(!url.startsWith('https://swubase.com/api/cards/official/'))throw Error('wrong origin');
        return original(url.replace('https://swubase.com',${JSON.stringify(server.url.origin)}),options)
      };
      const {main}=await import(${JSON.stringify(pathToFileURL(script).href)});
      await main(['init']);
      console.log(JSON.stringify([await main(['sync']),await main(['sync'])]));`;
    const proc = Bun.spawn(['node', '--input-type=module', '-e', prelude], {
      cwd: root,
      stdout: 'pipe',
      stderr: 'inherit',
    });
    const output = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(JSON.parse(output)).toMatchObject([
      { status: 'saved', bytes: officialCardListJson.byteLength },
      { status: 'unchanged', bytes: 0 },
    ]);
    expect({ manifests, downloads, compressed }).toEqual({
      manifests: 3,
      downloads: 2,
      compressed: true,
    });
  } finally {
    await server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
}
await checkDownloads();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 375, height: 720 } });
  const failures: string[] = [];
  page.on('pageerror', e => failures.push(e.message));
  page.on('request', req => {
    if (!req.url().startsWith('file:')) failures.push(req.url());
  });
  run(['init']);
  sync(
    { dataset: 'cards' },
    Object.values(JSON.parse(officialCardListJson.toString())),
    null,
    true,
  );
  const tournamentId = crypto.randomUUID();
  const event = sync({ dataset: 'tournament', tournamentId }, [
    { kind: 'tournament', tournamentId, name: '</script><script>window.injected=true</script>' },
    { kind: 'standing', leaderCardId: 'first', secondLeaderCardId: 'second', tournamentId },
    { kind: 'standing', leaderCardId: 'first', tournamentId },
    { kind: 'standing', leaderCardId: null, tournamentId },
  ]);
  const index = { dataset: 'events', filters: { country: 'FR' } };
  const key = sync(index, [{ tournamentId }]).key;
  const report = run(['dashboard', '--events=' + key]);
  const open = (path: string) => page.goto(pathToFileURL(join(cwd, path)).href);
  await open(report.open);
  await expect(page.getByText('Leader share')).toBeVisible();
  await expect(page.locator('progress')).toHaveCount(3);
  await expect(page.getByText('2 entries  ·  66.7%')).toBeVisible();
  expect(await page.evaluate(() => Object.hasOwn(window, 'injected'))).toBe(false);
  await page.getByRole('searchbox').fill('battlefield-marine');
  await expect(page.getByText('Battlefield Marine', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  sync(index, []);
  expect(existsSync(join(cwd, report.open))).toBe(false);
  expect(run(['explore', '--events=' + key]).leaderShare).toEqual([]);
  expect(run(['explore'])).toMatchObject({
    standings: 3,
    leaderShare: [
      { leader: 'first', n: 2, share: 2 / 3 },
      { leader: 'second', n: 1, share: 1 / 3 },
      { leader: 'unknown', n: 1, share: 1 / 3 },
    ],
  });
  run(['sync', '--stdin'], { entry: { ...event, status: 'removed' } });
  expect(run(['explore']).leaderShare).toEqual([]);
  const month = { dataset: 'games', month: '2026-03', includeCounters: false };
  const game = {
    playedAt: '2026-03-20T14:00:00Z',
    gameKey: 'one',
    matchKey: 'first',
    outcome: 'win',
    opponentLeaderCardId: 'vader',
    match: { outcome: 'win' },
  };
  sync(
    month,
    [
      game,
      {
        ...game,
        gameKey: 'two',
        matchKey: 'second',
        opponentLeaderCardId: 'boba',
        outcome: 'loss',
        match: { outcome: null },
      },
    ],
    account,
  );
  const privateReport = run(['dashboard', flag]);
  await open(privateReport.open);
  await expect(page.locator('body')).toContainText('2 games · 1 completed matches');
  await page.getByLabel('Opposing leader').selectOption('vader');
  await expect(page.locator('body')).toContainText('100.0%');
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  run(['purge', flag, '--confirm']);
  expect(existsSync(join(cwd, privateReport.open))).toBe(false);
  expect(failures).toEqual([]);
  console.log('Offline MCP dashboards passed in Chromium.');
} finally {
  await browser.close();
  rmSync(cwd, { recursive: true, force: true });
}
