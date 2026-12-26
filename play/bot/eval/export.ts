import { realpathSync, mkdirSync, renameSync, existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import postgres from 'postgres';
import { versions } from '../../engine/model.ts';
import { cluster } from './cluster.ts';
import { partition, recipe } from './split.ts';
import { listOf, deduplicate, type List, type Deck, type Split, splits } from './decks.ts';
import { capacity, sha, root, storage, storeFile } from './storage.ts';

// Never consult ambient DATABASE_URL, PGHOST or a developer .env. Both
// generated files must identify this exact checkout and its loopback DB.
export function localDatabase(
  meta: Record<string, string | undefined>,
  connection: string | undefined,
  checkout = root,
) {
  const digest = sha(checkout);
  const name = meta.SWUBASE_DB_NAME;
  const port = Number(meta.SWUBASE_DB_PORT);
  const id = meta.SWUBASE_WORKTREE_ID;
  if (
    !id ||
    meta.SWUBASE_WORKTREE_PATH !== checkout ||
    meta.SWUBASE_WORKTREE_PATH_HASH !== digest.slice(0, 16) ||
    !id.endsWith('-' + digest.slice(0, 8)) ||
    name !== 'swubase_' + id.replaceAll('-', '_') ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !connection
  )
    throw new Error('Not the isolated database of this worktree');
  let url: URL;
  try {
    url = new URL(connection);
  } catch {
    throw new Error('Invalid worktree database configuration');
  }
  if (
    url.hostname !== '127.0.0.1' ||
    url.protocol !== 'postgresql:' ||
    url.port !== String(port) ||
    url.pathname !== '/' + name ||
    url.username !== 'postgres' ||
    !url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Expected only the generated worktree database');
  return {
    host: '127.0.0.1',
    port,
    database: name,
    username: url.username,
    password: decodeURIComponent(url.password),
  };
}
async function config(file: string) {
  const path = join(root, file);
  if (realpathSync(path) !== path) throw new Error('Refusing linked configuration');
  return parseEnv(await Bun.file(path).text());
}
async function source() {
  const env = await config('.swubase/worktree-dev.env');
  const local = localDatabase(env, (await config('.env.worktree')).DATABASE_URL);
  const dump = env.SWUBASE_DUMP_SHA256;
  if (!dump || !/^[a-f0-9]{64}$/.test(dump)) throw new Error('Missing local source checksum');
  const sql = postgres({
    ...local,
    max: 1,
    ssl: false,
    prepare: false,
    connection: { default_transaction_read_only: true, application_name: 'swubot-export' },
  });
  try {
    const rows = await sql.begin('isolation level repeatable read read only', async tx => {
      const [db] =
        await tx`select current_database() as db, current_setting('transaction_read_only') as ro`;
      if (db?.db !== local.database || db.ro !== 'on')
        throw new Error('Read-only transaction required');
      // One occurrence per public imported deck, irrespective of how many
      // event links reference it. No names, accounts or tournament metadata.
      return tx<(Deck & { second: boolean })[]>`
        select d.leader_card_id_1 as leader,d.base_card_id as base,
          d.leader_card_id_2 is not null as second,
          coalesce((select json_agg(json_build_object('cardId',dc.card_id,'quantity',dc.quantity)
            order by dc.card_id) from deck_card dc
            where dc.deck_id=d.id and dc.board=1 and dc.quantity>0),'[]'::json) as deck
        from deck d
        where d.public=1 and d.user_id='swubase' and d.card_pool_id is null
          and exists(select from tournament_deck td join tournament t on t.id=td.tournament_id
            where t.imported and td.deck_id=d.id)
      `;
    });
    const rejected: Record<string, number> = {};
    const valid: List[] = [];
    for (const row of rows) {
      try {
        if (row.second) throw new Error('second-leader');
        valid.push(listOf(row));
      } catch (e) {
        if (
          !(e instanceof Error) ||
          !['second-leader', 'leader', 'base', 'size', 'quantity', 'mainboard'].includes(e.message)
        )
          throw e;
        rejected[e.message] = (rejected[e.message] ?? 0) + 1;
      }
    }
    return {
      dump,
      rows: rows.length,
      rejected,
      supported: valid.length,
      lists: deduplicate(valid),
    };
  } finally {
    await sql.end();
  }
}

export async function exportDecks() {
  capacity(1_000_000_000);
  const { dump, rows, rejected, supported, lists } = await source();
  const components = cluster(lists);
  const { result, heldCards } = partition(components);
  const sourceDigest = sha(JSON.stringify(lists.map(l => [l.id, l.weight])));
  const dir = join(storage, 'decks');
  mkdirSync(dir, { recursive: true });
  if (realpathSync(dir) !== dir) throw new Error('Refusing linked dataset root');
  const manifests = new Map<string, string>();
  const files = {} as Record<Split, string>;
  const development: Record<
    string,
    { lists: number; clusters: number; leaders: number; holdouts: number }
  > = {};
  for (const split of splits) {
    const entries = result.get(split)!;
    const cards = heldCards.get(split) ?? [];
    const data = JSON.stringify({ version: 1, split, sourceDigest, cards, entries }) + '\n';
    files[split] = sha(data);
    manifests.set(split + '.json', data);
    if (!split.startsWith('test-'))
      development[split] = {
        lists: entries.length,
        clusters: new Set(entries.map(e => e.cluster)).size,
        leaders: new Set(entries.map(e => e.leader)).size,
        holdouts: cards.length,
      };
  }
  const index = { recipe, versions, dump, sourceDigest, files };
  const json = JSON.stringify(index, null, 2) + '\n';
  const dataset = sha(json);
  const dest = join(dir, dataset);
  if (!existsSync(dest)) {
    const tmp = mkdtempSync(join(dir, '.export-'));
    for (const [name, data] of manifests) storeFile(tmp, name, data);
    storeFile(tmp, 'index.json', json);
    renameSync(tmp, dest);
  }
  return {
    dataset,
    rows,
    rejected,
    supported,
    unique: lists.length,
    components: components.length,
    development,
  };
}
if (import.meta.main) console.log(JSON.stringify(await exportDecks()));
