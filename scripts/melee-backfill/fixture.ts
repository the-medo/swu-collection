// Isolate committed integration tests in a unique schema in the local worktree DB.
// Include the real identity constraints and cascades without writing public rows.
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  root,
  worktreeTarget,
  worktreeDatabase,
} from '../worktree-dev/melee-backfill/inventory.ts';
import { runImport, type Command } from './importer.ts';

type Invoke = (cmd: Command) => ReturnType<typeof runImport>;
export async function inFixture<T>(
  bundle: Parameters<typeof runImport>[1],
  fn: (sql: postgres.Sql, invoke: Invoke) => Promise<T>,
) {
  const target = worktreeTarget(
    root,
    readFileSync(join(root, '.swubase/worktree-dev.env'), 'utf8'),
  );
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || url.pathname !== '/' + target.name || url.search || url.hash)
    throw Error('Expected the loopback worktree database.');
  const token = 'melee_test_' + randomUUID().replaceAll('-', '');
  const local = worktreeDatabase();
  const connect = () =>
    postgres(url.href, {
      max: 1,
      max_lifetime: null,
      prepare: false,
      onnotice: () => {},
      debug: false,
      // Connections must never fall back to public, including after a reconnect.
      connection: { search_path: token, application_name: token },
    });
  const db = connect();
  try {
    const [session] = await db`select pg_backend_pid() as pid`;
    // Verify that this session actually belongs to the labelled database.
    if (
      local.execute(`select count(*) from pg_stat_activity where datname=current_database()
    and pid=${Number(session.pid)} and application_name='${token}'`) !== '1'
    )
      throw Error('Wrong worktree database.');
    await db`create schema ${db(token)}`;
    try {
      await db
        .unsafe(
          `
    create table tournament(id uuid primary key default gen_random_uuid(),melee_id text,imported boolean default true);
    create table tournament_import(tournament_id uuid primary key references tournament,status text);
    create table tournament_deck(tournament_id uuid references tournament,deck_id uuid default gen_random_uuid(),
      melee_decklist_guid text,melee_player_username text,primary key(tournament_id,deck_id));
    create table tournament_match(id uuid primary key default gen_random_uuid());
    create table melee_connection(like public.melee_connection including all);
   `,
        )
        .simple();
      for (const name of ['0104_melee_player_identity', '0105_melee_backfill_journal']) {
        const migration = readFileSync(join(root, 'drizzle', name + '.sql'), 'utf8');
        await db.unsafe(migration.replaceAll('"public".', '')).simple();
      }
      const invoke: Invoke = async cmd => {
        const sql = connect();
        try {
          return await runImport(sql, bundle, token, cmd);
        } finally {
          await sql.end({ timeout: 5 });
        }
      };
      return await fn(db, invoke);
    } finally {
      await db`drop schema ${db(token)} cascade`;
    }
  } finally {
    await db.end({ timeout: 5 });
  }
}
