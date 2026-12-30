import { test, expect } from 'bun:test';
import { eq } from 'drizzle-orm';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { context, dbEnabled, fixture } from './testing/fixture.ts';
import { gameResult } from '../server/db/schema/game_result.ts';
import { deck } from '../server/db/schema/deck.ts';
import { deckVersion } from '../server/db/schema/deck_version.ts';
import {
  karabastRecording,
  recordingCard,
  recordingRound,
} from '../server/db/schema/karabast_recording.ts';
import { statisticsOperations } from '../server/lib/mcp/statistics.ts';
import { team } from '../server/db/schema/team.ts';
import { teamMember } from '../server/db/schema/team_member.ts';
import { teamDeck } from '../server/db/schema/team_deck.ts';
import { user } from '../server/db/schema/auth-schema.ts';
import { summarizeGames } from '../shared/lib/summarizeMatch.ts';

const resource = 'https://mcp.swubase.com/mcp';
const open = {
  bestOf: 3,
  wins: 1,
  losses: 0,
  status: 'in-progress',
  outcome: null,
  reason: null,
} as const;
const forfeit = { ...open, status: 'complete', outcome: 'loss', reason: 'forfeit' } as const;
const browser = {
  bestOf: 1,
  wins: 1,
  losses: 0,
  status: 'complete',
  outcome: 'win',
  reason: 'score',
} as const;

test('shared score respects abandonment, unfinished games, draws and forfeits over game wins', () => {
  const first = { isWinner: true, crossfire: { updated: 1, match: open } };
  expect(summarizeGames([first])).toMatchObject({ status: 'in-progress', result: undefined });
  expect(
    summarizeGames([first, { isWinner: null, crossfire: { updated: 2, match: forfeit } }]),
  ).toMatchObject({ completionReason: 'forfeit', result: 0 });
  expect(
    summarizeGames([
      {
        companion: { gameNumber: 2, match: { ...open, status: 'abandoned', reason: 'abandoned' } },
      },
    ]),
  ).toMatchObject({ status: 'abandoned', result: undefined });
  expect(summarizeGames([{ isWinner: null }])).toMatchObject({ result: 1 });
});
test.skipIf(!dbEnabled)(
  'private stats, linked versions, cross-month corrections, offline parity and membership rechecks',
  () =>
    fixture(async tx => {
      const ctx = context('swubase'),
        userId = ctx.actor.userId;
      const [list, stats, deckStats, teams, shared, manifest, page] = statisticsOperations(
        tx,
        resource,
      );
      const [parent] = await tx
        .insert(deck)
        .values({ userId, name: 'unpublished', format: 1 })
        .returning();
      const deckId = parent.id;
      const [version] = await tx.insert(deckVersion).values({ deckId, number: 1 }).returning();
      const base = {
        userId,
        gameSource: 'crossfire',
        deckId,
        matchId: 'private-series',
        leaderCardId: 'lando',
        opponentLeaderCardId: 'vader',
        hasInitiative: true,
        isWinner: true,
        gameNumber: 1,
        note: 'SECRET NOTE',
        createdAt: '2026-03-31T23:59:37Z',
        updatedAt: '2026-03-31T23:59:37Z',
        deckVersionId: version.id,
        otherData: { crossfire: { match: open, lobbyId: 'hidden-lobby' } },
        cardMetrics: { card: { played: 1, drawn: 1, other: 'PRIVATE' } },
        roundMetrics: { 1: { attacks: 2, hidden: 'PRIVATE' } },
      };
      await tx.insert(gameResult).values([
        { ...base, gameId: 'private-game' },
        { ...base, gameId: 'early', matchId: 'ongoing', hasInitiative: false, deckVersionId: null },
        { ...base, gameId: 'ignored', exclude: true },
        { ...base, gameId: 'practice', statisticsScope: 'practice' },
        { ...base, gameId: 'legacy', otherData: { crossfire: { resumed: true } } },
      ]);
      const selection = { dataset: 'games', month: '2026-03', includeCounters: true };
      const getEntry = async () =>
        (
          (await manifest.run({ selections: [{ selection }] }, ctx)) as {
            entries: { version: string; accountKey: string }[];
          }
        ).entries[0];
      const before = await getEntry();
      expect(
        await manifest.run({ selections: [{ selection, knownVersion: before.version }] }, ctx),
      ).toMatchObject({ entries: [{ status: 'unchanged', version: before.version }] });
      await tx.insert(gameResult).values({
        ...base,
        gameId: 'later',
        gameNumber: 2,
        isWinner: null,
        createdAt: '2026-04-01T00:01:00Z',
        updatedAt: '2026-04-01T00:01:00Z',
        otherData: { crossfire: { match: forfeit, lobbyId: 'hidden-lobby' } },
      });
      const entry = await getEntry();
      expect(before.version).not.toBe(entry.version);
      await expect(page.run({ selection, version: before.version }, ctx)).rejects.toMatchObject({
        status: 409,
      });
      const exported = await page.run({ selection, version: entry.version }, ctx);
      expect(exported).toMatchObject({ total: 2 });
      const encoded = JSON.stringify(exported);
      for (const key of [
        'private-game',
        'private-series',
        'SECRET NOTE',
        'hidden-lobby',
        'PRIVATE',
        'otherData',
        'userId',
        'lobbyId',
      ])
        expect(encoded).not.toContain(key);
      expect(await stats.run({ to: '2026-03-31' }, ctx)).toMatchObject({
        games: { played: 2, wins: 2 },
        excluded: 3,
        matches: { played: 1, losses: 1, inProgress: 1 },
      });
      expect(await stats.run({ initiative: false }, ctx)).toMatchObject({
        games: { played: 1 },
        matches: { played: 0, winRate: null },
      });
      const month = await stats.run({ from: '2026-04-01' }, ctx);
      expect(month).toMatchObject({
        games: { played: 1, draws: 1 },
        matches: { played: 1, losses: 1 },
      });
      const cwd = mkdtempSync(join(tmpdir(), 'swu-records-'));
      try {
        const run = (args: string[], stdin?: unknown) => {
          const result = Bun.spawnSync(
            [process.execPath, join(import.meta.dir, '../frontend/public/mcp/swu.mjs'), ...args],
            { cwd, stdin: Buffer.from(JSON.stringify(stdin ?? {})) },
          );
          expect(result.exitCode, result.stderr.toString()).toBe(0);
          return JSON.parse(result.stdout.toString());
        };
        run(['init']);
        const flag = '--private=' + entry.accountKey;
        run(['sync', '--stdin', flag], { entry, pages: [exported] });
        expect(run(['explore', flag]).matches).toMatchObject({ played: 1, loss: 1, unfinished: 1 });
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
      const [reported, observed, incomplete] = await tx
        .insert(gameResult)
        .values(
          ['server', 'browser', 'partial'].map((gameId, i) => ({
            ...base,
            gameId,
            gameSource: 'karabast',
            matchId: 'k-' + gameId,
            gameNumber: 1,
            otherData: { roundNumber: 5, fromKarabastBrowser: i !== 0 },
            cardMetrics: { card: { played: 7 } },
            roundMetrics: {},
          })),
        )
        .returning();
      await tx.insert(karabastRecording).values(
        [reported, observed, incomplete].map((r, i) => ({
          resultId: r.id,
          statsVersion: 1,
          playedAt: new Date('2026-01-05T05:30:45Z'),
          metadata: {
            version: 2 as const,
            partial: i === 2,
            seriesId: r.gameId,
            gameNumber: 1,
            match: browser,
          },
        })),
      );
      await tx.insert(recordingCard).values(
        [reported, observed].map(r => ({
          resultId: r.id,
          cardId: 'card',
          drawn: 2,
          resourced: 1,
          played: 2,
          copies: 3,
        })),
      );
      await tx
        .insert(recordingRound)
        .values({ resultId: observed.id, round: 2, resources: 3, ready: 1, hand: 4 });
      const report = await deckStats.run(
        { deckId: version.id, source: 'karabast', to: '2026-01-31' },
        ctx,
      );
      expect(report).toMatchObject({
        games: { played: 3 },
        versions: [
          {
            versionId: version.id,
            counters: {
              partial: 1,
              companionEligible: 2,
              cards: {
                unmeasured: 1,
                sources: [
                  {
                    source: 'reported',
                    rows: [{ metrics: { played: { total: 7, measured: 1 } } }],
                  },
                  {
                    source: 'companion',
                    rows: [{ metrics: { played: { total: 2 }, copies: { total: 3 } } }],
                  },
                ],
              },
              rounds: {
                unmeasured: 2,
                sources: [
                  {
                    source: 'companion',
                    rows: [{ id: '2', metrics: { resources: { total: 3 } } }],
                  },
                ],
              },
            },
          },
        ],
      });
      expect(
        ((await deckStats.run({ deckId }, ctx)) as { versions: object[] }).versions,
      ).toContainEqual(expect.objectContaining({ versionId: null }));
      await expect(deckStats.run({ deckId }, context())).rejects.toMatchObject({ status: 404 });
      expect(await list.run({}, context())).toMatchObject({ total: 0 });
      const first = (await list.run({ limit: 1 }, ctx)) as { nextCursor: string };
      expect(first.nextCursor).toBeTruthy();
      await expect(
        list.run({ cursor: first.nextCursor, stage: 'post' }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      const other = context(),
        peer = other.actor.userId;
      await tx.insert(user).values({
        id: peer,
        name: peer,
        displayName: peer,
        email: peer + '@test.invalid',
        emailVerified: true,
        currency: 'EUR',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const [group] = await tx
        .insert(team)
        .values({ name: 'Fixtures', shortcut: 'fixtures' })
        .returning();
      await tx
        .insert(teamMember)
        .values([userId, peer].map(id => ({ teamId: group.id, userId: id })));
      await tx.insert(teamDeck).values({ teamId: group.id, deckId });
      await tx
        .insert(gameResult)
        .values({ ...base, userId: peer, gameId: 'private-game', isWinner: false });
      expect(await teams.run({}, ctx)).toMatchObject({
        teams: [{ teamId: group.id, shortcut: 'fixtures' }],
      });
      const args = { team: group.id };
      const teamData = await shared.run({ team: 'fixtures' }, ctx);
      expect(teamData).toMatchObject({
        suppressed: false,
        distinctMatches: 5,
        intraTeamMatches: 1,
        perspectives: { games: { played: 7 } },
      });
      for (const key of [
        peer,
        'SECRET NOTE',
        'private-game',
        'gameKey',
        'unpublished',
        'hidden-lobby',
        'opponentId',
        'cardMetrics',
        'replay',
      ])
        expect(JSON.stringify(teamData)).not.toContain(key);
      const teamOnly = { ...ctx, actor: { ...ctx.actor, scopes: ['teams:stats:read'] } };
      await expect(list.run({}, teamOnly)).rejects.toMatchObject({ status: 403 });
      await expect(
        manifest.run(
          { selections: [{ selection }, { selection: { dataset: 'cards' } }] },
          teamOnly,
        ),
      ).rejects.toMatchObject({ status: 403 });
      const checkMonth = async (month: string, knownVersion?: string) =>
        (
          (await manifest.run(
            { selections: [{ selection: { ...selection, month }, knownVersion }] },
            ctx,
          )) as { entries: { version: string; status: string }[] }
        ).entries[0];
      const january = await checkMonth('2026-01');
      expect((await checkMonth('2026-01', january.version)).status).toBe('unchanged');
      await tx
        .update(recordingCard)
        .set({ played: 1 })
        .where(eq(recordingCard.resultId, observed.id));
      const corrected = await checkMonth('2026-01', january.version);
      expect(corrected.status).toBe('changed');
      expect(corrected.version).not.toBe(january.version);
      expect((await checkMonth('2026-02')).status).toBe('removed');
      await tx
        .update(karabastRecording)
        .set({ playedAt: new Date('2026-02-01T00:00:00Z') })
        .where(eq(karabastRecording.resultId, observed.id));
      expect((await checkMonth('2026-01', corrected.version)).status).toBe('changed');
      const february = await checkMonth('2026-02');
      expect(february.status).toBe('changed');
      await tx.update(gameResult).set({ exclude: true }).where(eq(gameResult.id, observed.id));
      expect((await checkMonth('2026-02', february.version)).status).toBe('removed');
      await tx.delete(gameResult).where(eq(gameResult.id, observed.id));
      expect((await checkMonth('2026-02', february.version)).status).toBe('removed');
      await tx.delete(teamDeck).where(eq(teamDeck.teamId, group.id));
      expect(await shared.run(args, ctx)).toMatchObject({ suppressed: true });
      await tx.insert(teamDeck).values({ teamId: group.id, deckId });
      await tx.delete(teamMember).where(eq(teamMember.userId, peer));
      expect(await shared.run(args, ctx)).toMatchObject({ suppressed: true });
      await expect(shared.run(args, other)).rejects.toMatchObject({ status: 404 });
    }),
  15000,
);
