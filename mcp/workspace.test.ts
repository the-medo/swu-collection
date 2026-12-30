import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { createWorkspaceTools } from './workspace.ts';
import { accountKey, pager, sha256 } from './data.ts';
import { toolSuccess } from './tools/results.ts';
import { officialCardsRoute } from '../server/routes/cards/official.ts';
import { officialCardDescriptor } from '../server/lib/cards/officialCardList.ts';
import { inputHash } from './articles/receipts.ts';

const resource = 'https://mcp.swubase.com/mcp';
const actor = { userId: 'owner', clientId: 'client', scopes: ['cards:read'] };
const ctx = { actor, websiteOrigin: 'https://swubase.com' };
const [guide, manifest, page] = createWorkspaceTools(drizzle.mock(), resource);
const selection = { dataset: 'cards' as const };
test('card-only workspace verifies the exact asset and all fallback pages, with no database', async () => {
  const descriptor = await officialCardsRoute.request('/manifest.json');
  expect(descriptor.headers.get('cache-control')).toBe('no-store');
  expect(await descriptor.json()).toEqual(officialCardDescriptor);
  const bytes = await (
    await officialCardsRoute.request('/' + officialCardDescriptor.version + '.json.gz')
  ).arrayBuffer();
  expect(sha256(Buffer.from(bytes))).toBe(officialCardDescriptor.version);
  const result = await manifest.execute({ selections: [{ selection }] }, ctx);
  expect(result.entries).toMatchObject([
    {
      selection,
      status: 'changed',
      version: officialCardDescriptor.version,
      bytes: bytes.byteLength,
    },
  ]);
  const again = await manifest.execute(
    { selections: [{ selection, knownVersion: officialCardDescriptor.version }] },
    ctx,
  );
  expect(again.entries).toMatchObject([{ status: 'unchanged' }]);
  expect(JSON.stringify(again).length).toBeLessThan(1600);
  const all: unknown[][] = [];
  let cursor: string | undefined;
  do {
    const part = await page.execute(
      { selection, version: officialCardDescriptor.version, limit: 100, cursor },
      ctx,
    );
    toolSuccess(part);
    expect(part.pageChecksum).toBe(sha256(JSON.stringify(part.items)));
    expect(part.offset).toBe(all.length);
    for (const card of part.items as { cardId: string }[]) all.push([card.cardId, card]);
    cursor = part.nextCursor as string | undefined;
  } while (cursor);
  expect(sha256(JSON.stringify(Object.fromEntries(all)))).toBe(officialCardDescriptor.version);
  expect(guide.execute({}, ctx)).toHaveProperty('instructions');
  await expect(
    page.execute({ selection, version: sha256('wrong'), limit: 25 }, ctx),
  ).rejects.toMatchObject({ status: 409 });
});

test('check the union of permissions before reading even one batch element, bind cursors to access and filters', async () => {
  const args = {
    selections: [
      { selection },
      { selection: { dataset: 'events' } },
      { selection: { dataset: 'games', month: '2026-03' } },
    ],
  };
  expect(manifest.requiredScopes(args)).toEqual(['cards:read', 'tournaments:read', 'games:read']);
  const denied = await manifest.invoke(args, ctx, async () => {
    throw Error('must not meter or invoke');
  });
  expect(denied).toMatchObject({ isError: true, structuredContent: { code: 'forbidden' } });
  const cursor = pager(actor, selection).next(5, true)!;
  expect(pager(actor, selection, cursor).offset).toBe(5);
  for (const changed of [
    { ...actor, userId: 'other' },
    { ...actor, clientId: 'elsewhere' },
    { ...actor, scopes: [...actor.scopes, 'games:read'] },
  ]) {
    expect(accountKey(changed, resource)).not.toBe(accountKey(actor, resource));
    expect(() => pager(changed, selection, cursor)).toThrow();
  }
  expect(() => pager(actor, {}, cursor)).toThrow();
  expect(() => pager(actor, selection, cursor.replace(/^5\.\d+/, '5.1'))).toThrow();
});

test('private project keys are stable per grant and change with the game identifier key', () => {
  const original = process.env.MCP_OPERATIONS_SECRET;
  try {
    process.env.MCP_OPERATIONS_SECRET = crypto.randomUUID();
    const first = accountKey(actor, resource);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(accountKey(actor, resource)).toBe(first);
    process.env.MCP_OPERATIONS_SECRET = crypto.randomUUID();
    expect(accountKey(actor, resource)).not.toBe(first);
  } finally {
    if (original === undefined) delete process.env.MCP_OPERATIONS_SECRET;
    else process.env.MCP_OPERATIONS_SECRET = original;
  }
});

test('starter verifies and atomically replaces complete snapshots, isolates accounts and preserves user files', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'swu-project-'));
  const cli = join(import.meta.dir, '../frontend/public/mcp/swu.mjs');
  const run = (args: string[], stdin?: unknown, pass = true) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      stdin: Buffer.from(JSON.stringify(stdin ?? {})),
    });
    expect(result.exitCode === 0, Buffer.from(result.stderr).toString()).toBe(pass);
    return pass ? JSON.parse(result.stdout.toString()) : null;
  };
  const id = crypto.randomUUID();
  const data = [
    { kind: 'tournament', tournamentId: id },
    { kind: 'standing', tournamentId: id, leaderCardId: 'lando' },
  ];
  function bundle(selection: object, rows: object[], account: string | null = null) {
    const text = JSON.stringify(rows),
      version = sha256(text);
    const entry = {
      schemaVersion: 1,
      selection,
      resource,
      accountKey: account,
      key: inputHash([resource, account, selection]),
      version,
      checksum: version,
      count: rows.length,
      status: 'changed',
      asOf: new Date().toISOString(),
      bytes: Buffer.byteLength(text),
    };
    return {
      entry,
      pages: rows.map((row, i) => ({
        ...entry,
        total: rows.length,
        items: [row],
        offset: i,
        pageChecksum: sha256(JSON.stringify([row])),
        nextCursor: i === rows.length - 1 ? null : 'next',
      })),
    };
  }
  try {
    writeFileSync(join(cwd, 'AGENTS.md'), 'preserve me');
    run(['init']);
    run(['init']);
    const event = bundle({ dataset: 'tournament', tournamentId: id }, data);
    const sync = ['sync', '--stdin'];
    run(sync, event);
    const foreign = 'https://unrelated.example/mcp';
    run(
      sync,
      {
        ...event,
        entry: {
          ...event.entry,
          status: 'removed',
          resource: foreign,
          key: inputHash([foreign, null, event.entry.selection]),
        },
      },
      false,
    );
    run(
      sync,
      { ...event, pages: event.pages.map(page => ({ ...page, resource: foreign })) },
      false,
    );
    run(
      sync,
      { ...event, pages: event.pages.map(page => ({ ...page, selection: { dataset: 'cards' } })) },
      false,
    );
    run(sync, { ...event, pages: event.pages.slice(0, 1) }, false);
    run(sync, { ...event, pages: event.pages.toReversed() }, false);
    run(sync, { ...event, entry: { ...event.entry, key: '../AGENTS.md' } }, false);
    expect(run(['explore']).leaderShare).toEqual([{ leader: 'lando', n: 1, share: 1 }]);
    expect(run(sync, { entry: { ...event.entry, status: 'unchanged' } }).bytes).toBe(0);
    const file = join(cwd, '.swu/public', event.entry.key + '-' + event.entry.version + '.json');
    writeFileSync(file, 'bad');
    expect(run(['status'])[0].verified).toBe(false);
    run(sync, { entry: { ...event.entry, status: 'unchanged' } }, false);
    run(sync, event);
    const account = accountKey(actor, resource),
      flag = '--private=' + account;
    const privateData = bundle(
      { dataset: 'games', month: '2026-02', includeCounters: false },
      [{ gameKey: 'game', playedAt: '2026-02-01', outcome: 'win' }],
      account,
    );
    run(sync, privateData, false);
    run([...sync, flag], privateData);
    run([...sync, '--private=' + 'b'.repeat(64)], privateData, false);
    for (const invalid of [
      ['--private', account],
      ['--private'],
      ['--privte=' + account],
      [flag, flag],
      ['--stdin'],
    ])
      run(['purge', ...invalid, '--confirm'], undefined, false);
    expect(run(['status'])).toHaveLength(1);
    expect(run(['status', flag])).toHaveLength(1);
    expect(run(['explore', flag]).byVersion[0].winRate).toBe(1);
    expect(run(['explore']).byVersion).toEqual([]);
    run(sync, { entry: { ...event.entry, status: 'removed' } });
    expect(run(['status'])).toEqual([]);
    const partition = join(cwd, '.swu/private', account);
    const orphan = join(partition, 'c'.repeat(64) + '-' + sha256('old') + '.json');
    const interrupted = orphan + '.' + crypto.randomUUID() + '.tmp';
    const interruptedDashboard = join(partition, 'dashboard.html.' + crypto.randomUUID() + '.tmp');
    const myFile = join(partition, 'my-analysis.json');
    const link = join(partition, 'b'.repeat(64) + '-' + sha256('links') + '.json');
    for (const file of [orphan, interrupted, interruptedDashboard, myFile])
      writeFileSync(file, 'keep unrelated data');
    symlinkSync(myFile, link);
    run(['purge', flag], undefined, false);
    expect(existsSync(orphan)).toBe(true);
    expect(run(['purge', flag, '--confirm'])).toEqual({
      partition: join('.swu/private', account),
      removed: 4,
      kept: 2,
    });
    for (const file of [orphan, interrupted, interruptedDashboard])
      expect(existsSync(file)).toBe(false);
    expect(readFileSync(link, 'utf8')).toBe('keep unrelated data');
    expect(run(['status', flag])).toEqual([]);
    const index = join(partition, 'manifest.json');
    writeFileSync(index, '{"purpose":"my own manifest"}');
    expect(run(['purge', flag, '--confirm'])).toEqual({
      partition: join('.swu/private', account),
      removed: 0,
      kept: 3,
    });
    expect(readFileSync(index, 'utf8')).toBe('{"purpose":"my own manifest"}');
    symlinkSync(cwd, join(cwd, '.swu/private', 'a'.repeat(64)));
    run(['status', '--private=' + 'a'.repeat(64)], undefined, false);
    expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toBe('preserve me');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15000);
