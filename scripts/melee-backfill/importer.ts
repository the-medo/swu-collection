import type postgres from 'postgres';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { UsageError } from '../worktree-dev/melee-backfill/store.ts';
import type { readExport } from '../worktree-dev/melee-backfill/validate.ts';

type Bundle = ReturnType<typeof readExport>;
type SQL = postgres.Sql;
export type Command = { action: 'preview' | 'canary' | 'apply' | 'rollback'; confirm?: string };
type Candidate = {
  line: number;
  event: string;
  tournament_id: string;
  deck_id: string;
  stored_deck: string;
  label: string;
  outcome: string;
  appearance_id: string | null;
  reverted: boolean;
  recoverable: boolean;
};
type Item = Pick<
  Candidate,
  'line' | 'tournament_id' | 'deck_id' | 'stored_deck' | 'label' | 'appearance_id'
>;
const item = (r: Candidate): Item => ({
  line: r.line,
  tournament_id: r.tournament_id,
  deck_id: r.deck_id,
  stored_deck: r.stored_deck,
  label: r.label,
  appearance_id: r.appearance_id,
});
const check: (condition: unknown, message: string) => asserts condition = (value, msg) => {
  if (!value) throw new UsageError(msg);
};

// One private session per invocation. Both staging and the advisory lock disappear
// on disconnect. The write path also requires the session's pg_temp views.
async function stage(sql: SQL, bundle: Bundle) {
  check(bundle.manifest.formatVersion === 3, 'Only reviewed version 3 evidence is supported.');
  await sql`set statement_timeout='60s'`;
  await sql`set lock_timeout='2s'`;
  await sql`set idle_in_transaction_session_timeout='30s'`;
  await sql`set timezone='UTC'`;
  await sql`select set_config('swubase.melee_digest',${bundle.manifest.sha256},false),
    set_config('swubase.melee_event','',false)`;
  await sql.file(join(import.meta.dir, '../worktree-dev/melee-backfill/classify.sql')).simple();
  await sql.file(join(import.meta.dir, 'journal.sql')).simple();
  for (let i = 0; i < bundle.rows.length; i += 2000) {
    const rows = bundle.rows.slice(i, i + 2000).map((row, offset) => ({
      line: i + offset + 1,
      event: row.meleeTournamentId,
      deck: row.decklistGuid,
      entrant: row.entrantId,
      guid: row.meleeUserId,
      username: row.username,
      observed: row.accountObservedAt,
      direct: row.source === 'player-details' && !row.requiresReview,
    }));
    await sql`insert into pg_temp.evidence ${sql(rows)}`;
  }
  await sql`analyze pg_temp.evidence`;
}

function group(rows: Candidate[]) {
  const result = new Map<string, Item[]>();
  for (const row of rows) {
    if (!result.has(row.event)) result.set(row.event, []);
    result.get(row.event)!.push(item(row));
  }
  return result;
}

async function plan(sql: SQL, bundle: Bundle, target: string) {
  return sql.begin('isolation level repeatable read read only', async tx => {
    const [db] = await tx`select current_database() as db, current_user as role,
      inet_server_addr()::text as host, inet_server_port() as port,
      'melee_backfill_entry'::regclass::oid::text as journal`;
    const [{ summary }] = await tx`select summary from pg_temp.outcome_summary`;
    const direct = await tx<Candidate[]>`select event,line,tournament_id,deck_id,stored_deck,label,
      outcome,appearance_id,reverted,recoverable from pg_temp.checked where direct order by event,line`;
    const [{ n }] = await tx`select count(*)::int as n from melee_backfill_entry
      where digest=${bundle.manifest.sha256}`;
    const journaled = direct.filter(r => r.appearance_id !== null);
    check(
      summary.records === bundle.rows.length &&
        direct.length === bundle.direct &&
        journaled.length === n,
      'Source, target or journal counts did not reconcile.',
    );
    const outstanding = journaled.filter(r => !r.reverted);
    const reverted = n - outstanding.length;
    const pending = direct.filter(r => r.outcome === 'new' && !r.appearance_id);
    const safe = outstanding.filter(r => r.recoverable);
    const additions = group(pending),
      removals = group(safe);
    const canary = [...additions].find(([, rows]) => rows.length <= 25);
    const hash = createHash('sha256')
      .update(JSON.stringify([target, db, bundle.manifest.sha256, direct]))
      .digest('hex');
    const token = (action: string) =>
      createHash('sha256')
        .update(action + '-' + hash)
        .digest('hex');
    const approvals = {
      canary: n === 0 && canary ? token('canary') : undefined,
      apply: n > 0 && !reverted && safe.length === n && additions.size ? token('apply') : undefined,
      rollback: safe.length ? token('rollback') : undefined,
    };
    return {
      additions,
      removals,
      canary,
      approvals,
      report: {
        ...summary,
        direct: direct.length,
        requiresReview: bundle.requiresReview,
        eligible: pending.length,
        events: additions.size,
        canaryRows: approvals.canary ? canary?.[1].length : undefined,
        journal: {
          recorded: n,
          reverted,
          recoverable: safe.length,
          protected: outstanding.length - safe.length,
        },
      },
    };
  });
}

// Match the event lock taken by captureAppearances. A new queue row or deck
// needs its parent's FK lock. Existing rows must be locked and checked afresh.
async function lockEvent(tx: SQL, event: string, rows: Item[], undo: boolean) {
  await tx`select set_config('swubase.melee_event',${event},true)`;
  const events =
    await tx`select id from tournament where imported and melee_id=${event} order by id for update`;
  check(
    events.length === 1 && events[0].id === rows[0].tournament_id,
    'Tournament changed. Preview again.',
  );
  const id = events[0].id;
  const [job] = await tx`select status from tournament_import where tournament_id=${id} for update`;
  check(
    job?.status !== 'pending' && job?.status !== 'running',
    'An import has started. Preview again.',
  );
  await tx`select deck_id from tournament_deck where tournament_id=${id} order by deck_id for update`;
  await tx`select id from melee_appearance where tournament_id=${id} order by id for update`;
  if (undo) {
    await tx`select deck_id from melee_appearance_deck where tournament_id=${id} for update`;
    await tx`select n.id from melee_name_observation n join melee_appearance a on a.id=n.appearance_id
        where a.tournament_id=${id} for update of n`;
  }
  await tx`create temp table batch on commit drop as
    select c.*,gen_random_uuid() as new_id from pg_temp.checked c
    where c.direct and ${undo ? tx`c.recoverable` : tx`c.outcome='new' and c.appearance_id is null`}`;
  const actual = await tx<
    Candidate[]
  >`select line,tournament_id,deck_id,stored_deck,label,appearance_id from pg_temp.batch order by line`;
  check(
    JSON.stringify(actual.map(item)) === JSON.stringify(rows),
    'Event evidence changed. Preview again.',
  );
}

async function insertEvent(tx: SQL, expected: number) {
  // Separate statements let a concurrent insertion of a player in another event
  // win without mistaking that player for one created by this import.
  await tx`create temp table created on commit drop as
    with inserted as (
      insert into melee_player(melee_user_id) select guid from pg_temp.batch order by guid
      on conflict(melee_user_id) do nothing returning id
    ) select id from inserted`;
  const appearances = await tx`insert into melee_appearance
      (id,tournament_id,melee_tournament_id,entrant_id,player_id,original_label,observed_at)
    select b.new_id,b.tournament_id,b.event,b.entrant,p.id,b.label,b.observed
    from pg_temp.batch b join melee_player p on p.melee_user_id=b.guid`;
  const links =
    await tx`insert into melee_appearance_deck(tournament_id,deck_id,appearance_id,decklist_guid)
    select tournament_id,deck_id,new_id,stored_deck from pg_temp.batch`;
  const names =
    await tx`insert into melee_name_observation(appearance_id,source,username,first_seen,last_seen)
    select new_id,'details',username,observed,observed from pg_temp.batch`;
  const receipts =
    await tx`insert into melee_backfill_entry(digest,line,appearance_id,created_player_id,applied_xid)
    select current_setting('swubase.melee_digest'),b.line,a.id,p.id,a.xmin::text
    from pg_temp.batch b join melee_appearance a on a.id=b.new_id
    left join pg_temp.created p on p.id=a.player_id`;
  check(
    [appearances, links, names, receipts].every(r => r.count === expected),
    'Insert count mismatch.',
  );
  const [{ n }] = await tx`select count(*)::int as n from pg_temp.checked c
    join pg_temp.batch b using(line) where c.recoverable and c.appearance_id=b.new_id`;
  check(n === expected, 'New identities did not reconcile.');
}

async function revertEvent(tx: SQL, expected: number) {
  // Only unchanged, journal-owned triples with no later observations, decks or
  // matches reach this point. Delete through the existing cascading FKs.
  const receipts = await tx`update melee_backfill_entry j set reverted_at=now()
    from pg_temp.batch b where j.appearance_id=b.appearance_id and j.line=b.line
      and j.digest=current_setting('swubase.melee_digest') and j.reverted_at is null`;
  const removed = await tx`delete from melee_appearance a using pg_temp.batch b
    where a.id=b.appearance_id and b.recoverable`;
  check(removed.count === expected && receipts.count === expected, 'Rollback count mismatch.');
  // The creator may be an earlier event in the same file. Only consider the
  // accounts of appearances just removed. Never remove an existing account.
  await tx`delete from melee_player p using pg_temp.batch b,melee_backfill_entry j
    where p.melee_user_id=b.guid and p.id=j.created_player_id
      and j.digest=current_setting('swubase.melee_digest') and j.reverted_at is not null
      and p.xmin::text=j.applied_xid
      and not exists(select from melee_appearance a where a.player_id=p.id)
      and not exists(select from melee_connection mc where mc.melee_user_id=p.melee_user_id)`;
}

export async function runImport(sql: SQL, bundle: Bundle, target: string, command: Command) {
  const [lock] = await sql`select pg_try_advisory_lock(182471,9001) as acquired`;
  check(lock.acquired, 'Another Melee import is running.');
  try {
    return await execute(sql, bundle, target, command);
  } finally {
    // Socket teardown can lag behind a subsequent preview on another connection.
    await sql`select pg_advisory_unlock(182471,9001)`;
  }
}

async function execute(sql: SQL, bundle: Bundle, target: string, command: Command) {
  await stage(sql, bundle);
  const preview = await plan(sql, bundle, target);
  const { action, confirm } = command;
  if (action === 'preview') return { action, ...preview.report, approvals: preview.approvals };
  check(
    confirm && preview.approvals[action] === confirm,
    'Operation unavailable or plan changed. Preview again.',
  );
  const undo = action === 'rollback';
  const events = undo
    ? preview.removals
    : action === 'canary'
      ? new Map([preview.canary!])
      : preview.additions;
  let committed = 0;
  for (const [event, rows] of events) {
    await sql.begin(async tx => {
      await lockEvent(tx, event, rows, undo);
      if (undo) await revertEvent(tx, rows.length);
      else await insertEvent(tx, rows.length);
    });
    committed += rows.length;
  }
  const after = await plan(sql, bundle, target);
  const before = preview.report.journal;
  check(
    undo
      ? after.report.journal.reverted === before.reverted + committed
      : after.report.journal.recorded === before.recorded + committed,
    'Journal changed. Preview again.',
  );
  return { action, committed, eventsCommitted: events.size, after: after.report };
}
