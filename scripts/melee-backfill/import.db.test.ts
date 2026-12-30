import { test, expect } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type postgres from 'postgres';
import { validateExport } from '../worktree-dev/melee-backfill/validate.ts';
import { inFixture } from './fixture.ts';

const dbTest = test.skipIf(process.env.SWUBASE_MELEE_DB_TEST !== '1');
const guid = (i: number) => 'aaaa0000-bbbb-4444-8888-' + String(i).padStart(12, '0');
const generation = 'a'.repeat(64),
  when = '2026-03-01T10:00:00.000Z';
const rows = [1, 2, 2, 3, 4, 1].map((player, i) => ({
  meleeTournamentId: String(i + 1),
  decklistGuid: guid(i + 1),
  entrantId: 123,
  meleeUserId: guid(50 + player),
  username: 'Name' + player,
  accountObservedAt: when,
  observedAt: when,
  sourceGeneration: generation,
  parserVersion: 1,
  source: i === 5 ? 'standings-username' : 'player-details',
  requiresReview: i === 5,
  verifiedDecklistGuid: guid(i === 5 ? 1 : i + 1),
}));
const bytes = Buffer.from(rows.map(row => JSON.stringify(row) + '\n').join(''));
const sha256 = createHash('sha256').update(bytes).digest('hex');
const bundle = validateExport(
  {
    mode: 'review',
    formatVersion: 3,
    runId: guid(10),
    sha256,
    generation,
    parserVersion: 1,
    exportedAt: when,
    records: 6,
    total: 6,
    missing: 0,
    direct: 5,
    requiresReview: 1,
    accounts: 4,
    parentSha256: 'b'.repeat(64),
  },
  bytes,
  sha256,
);
const preview = { action: 'preview' } as const;

async function seed(sql: postgres.Sql) {
  for (const r of rows) {
    const [{ id }] =
      await sql`insert into tournament(melee_id) values(${r.meleeTournamentId}) returning id`;
    await sql`insert into tournament_deck(tournament_id,melee_decklist_guid,melee_player_username)
     values(${id},${r.decklistGuid.toUpperCase()},'Past label')`;
  }
  await sql`insert into melee_player(melee_user_id) values(${guid(51)})`;
  await sql`insert into melee_connection(user_id,melee_user_id,username,display_name)
   values('owner',${guid(51)},'Original','Original')`;
}

dbTest(
  'pinned canary, committed restart, idempotency, protected rollback and sanitizer',
  async () => {
    await inFixture(bundle, async (db, run) => {
      await seed(db);
      const before = await run(preview);
      expect(before).toMatchObject({
        eligible: 5,
        requiresReview: 1,
        approvals: { apply: undefined },
      });
      await expect(run({ action: 'apply', confirm: before.approvals.canary })).rejects.toThrow(
        'Operation unavailable',
      );
      await db`update tournament_deck set melee_player_username='Changed' where melee_decklist_guid=${guid(1).toUpperCase()}`;
      await expect(run({ action: 'canary', confirm: before.approvals.canary })).rejects.toThrow(
        'plan changed',
      );
      const canary = await run({
        action: 'canary',
        confirm: (await run(preview)).approvals.canary,
      });
      expect(canary.committed).toBe(1);
      expect((await db`select decklist_guid from melee_appearance_deck`)[0].decklist_guid).toBe(
        guid(1).toUpperCase(),
      );
      expect((await db`select original_label from melee_appearance`)[0].original_label).toBe(
        'Changed',
      );
      // An error journaling the third event must discard its entire transaction.
      await db`alter table melee_backfill_entry add constraint fail_line check(line<>3)`;
      const resume = (await run(preview)).approvals.apply;
      await expect(run({ action: 'apply', confirm: resume })).rejects.toThrow();
      const interrupted = await run(preview);
      expect(interrupted).toMatchObject({ eligible: 3, journal: { recorded: 2, recoverable: 2 } });
      await db`alter table melee_backfill_entry drop constraint fail_line`;
      await expect(run({ action: 'apply', confirm: resume })).rejects.toThrow('plan changed');
      expect((await run({ action: 'apply', confirm: interrupted.approvals.apply })).committed).toBe(
        3,
      );
      const complete = await run(preview);
      expect(complete).toMatchObject({
        eligible: 0,
        outcomes: { identical: 5, review: 1 },
        journal: { recorded: 5, recoverable: 5 },
      });
      expect(complete.approvals.apply).toBeUndefined();
      // The new capture also updates an appearance when its contents are identical.
      await db`update melee_appearance set entrant_id=entrant_id where melee_tournament_id='4'`;
      await db`insert into melee_name_observation(appearance_id,source,username)
    select id,'standing','Later' from melee_appearance where melee_tournament_id='5'`;
      await expect(
        run({ action: 'rollback', confirm: complete.approvals.rollback }),
      ).rejects.toThrow('plan changed');
      const recovery = await run(preview);
      expect(recovery.journal.protected).toBe(2);
      expect(
        (await run({ action: 'rollback', confirm: recovery.approvals.rollback })).committed,
      ).toBe(3);
      const end = await run(preview);
      expect(end.approvals).toEqual({ apply: undefined, rollback: undefined, canary: undefined });
      expect(end.journal).toEqual({ recorded: 5, reverted: 3, recoverable: 0, protected: 2 });
      expect(
        (await db`select melee_tournament_id as id from melee_appearance order by id`).map(
          r => r.id,
        ),
      ).toEqual(['4', '5']);
      expect(
        (await db`select melee_user_id as id from melee_player order by id`).map(r => r.id),
      ).toEqual([guid(51), guid(53), guid(54)]);
      expect((await db`select username from melee_connection`)[0].username).toBe('Original');
      // Exercise only the identity block, using the isolated fixture's search path.
      const source = readFileSync(
        join(import.meta.dir, '../remote-dev/sql/001-core-data.sql'),
        'utf8',
      );
      const block = source
        .match(/DO \$melee_identity\$[\s\S]*?\$melee_identity\$;/)![0]
        .replaceAll("'public.", "'");
      await db.unsafe(block);
      expect(await db`select * from melee_backfill_entry`).toHaveLength(0);
      await db`drop table melee_backfill_entry`;
      await db.unsafe(block);
    });
  },
  20000,
);

dbTest(
  'overlap, active queue, cleared event and later match references stay protected',
  async () => {
    await inFixture(bundle, async (db, run) => {
      await seed(db);
      await db`select pg_advisory_lock(182471,9001)`;
      await expect(run(preview)).rejects.toThrow('Another Melee import');
      await db`select pg_advisory_unlock(182471,9001)`;
      await db`insert into tournament_import select id,'running' from tournament where melee_id='2'`;
      const ready = await run(preview);
      expect(ready.outcomes['active-import']).toBe(1);
      await run({ action: 'canary', confirm: ready.approvals.canary });
      const plan = await run(preview);
      await run({ action: 'apply', confirm: plan.approvals.apply });
      await db`delete from melee_appearance where melee_tournament_id='1'`;
      await db`with m as (insert into tournament_match default values returning id)
    insert into melee_appearance_match(match_id,side,appearance_id)
    select m.id,1,a.id from m,melee_appearance a where a.melee_tournament_id='3'`;
      const stale = await run(preview);
      expect(stale.journal.protected).toBe(2);
      expect(stale.eligible).toBe(0);
      await run({ action: 'rollback', confirm: stale.approvals.rollback });
      expect(await db`select * from melee_appearance_match`).toHaveLength(1);
      expect(await db`select * from melee_appearance`).toHaveLength(1);
    });
  },
  20000,
);

for (const action of ['canary', 'rollback'] as const)
  dbTest(
    action + ' rechecks changes that commit while waiting for the tournament lock',
    async () => {
      await inFixture(bundle, async (db, run) => {
        await seed(db);
        if (action === 'rollback')
          await run({ action: 'canary', confirm: (await run(preview)).approvals.canary });
        const { approvals } = await run(preview);
        let result: Promise<string> | undefined;
        await db.begin(async tx => {
          const [{ id }] = await tx`select id from tournament where melee_id='1' for update`;
          if (action === 'canary')
            await tx`insert into tournament_import(tournament_id,status) values(${id},'pending')`;
          else
            await tx`insert into melee_name_observation(appearance_id,source,username)
          select id,'standing','Later' from melee_appearance where tournament_id=${id}`;
          result = run({ action, confirm: approvals[action] }).then(
            () => 'unexpected commit',
            e => String(e.message),
          );
          // Synchronize on the importer's actual blocked lock request, not a timing guess.
          const until = Date.now() + 5000;
          while (Date.now() < until) {
            const [row] = await tx`select exists(select from pg_stat_activity where
          application_name=current_setting('application_name') and
          pg_backend_pid()=any(pg_blocking_pids(pid))) as blocked`;
            if (row.blocked) return;
            await tx`select pg_stat_clear_snapshot()`;
            await Bun.sleep(20);
          }
          throw Error('Importer never waited for the event lock');
        });
        expect(await result).toContain(
          action === 'canary' ? 'An import has started' : 'Event evidence changed',
        );
        const expected = action === 'canary' ? 0 : 1;
        expect(await db`select * from melee_backfill_entry where reverted_at is null`).toHaveLength(
          expected,
        );
        expect(await db`select * from melee_appearance`).toHaveLength(expected);
        if (action === 'rollback')
          expect(await db`select * from melee_name_observation`).toHaveLength(2);
      });
    },
    15000,
  );
