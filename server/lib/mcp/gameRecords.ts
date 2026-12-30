import { and, desc, eq, gt, inArray, or, sql, type SQL } from 'drizzle-orm';
import { gameResult as game } from '../../db/schema/game_result.ts';
import { karabastRecording as rec } from '../../db/schema/karabast_recording.ts';
import { teamMember } from '../../db/schema/team_member.ts';
import { teamDeck } from '../../db/schema/team_deck.ts';
import { summarizeGames } from '../../../shared/lib/summarizeMatch.ts';
import { isPracticeResult } from '../../../shared/lib/statisticsScope.ts';
import { matchSchema } from '../../../shared/karabast/recording.ts';
import { signature } from '../../../mcp/data.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';
import type { PersonalDataset } from '../../../mcp/workspace.ts';
import type { GameFilters } from '../../../mcp/owner/statistics.ts';
import { countsForStatistics } from '../karabast-recordings/derived.ts';
import type { Database } from '../creators/types.ts';

// Companion can upload days after the game. Keep playback dates consistent with
// the tracker. Native Crossfire publishes created_at at game end, in UTC.
export const played = sql`coalesce(${rec.playedAt}, ${game.createdAt} at time zone 'UTC')`;
const iso = (date: SQL) =>
  sql<string>`to_char(${date} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
export const resultFields = {
  id: game.id,
  gameId: game.gameId,
  source: game.gameSource,
  playedAt: iso(played),
  deckId: game.deckId,
  versionId: game.deckVersionId,
  gameNumber: game.gameNumber,
  leaderCardId: game.leaderCardId,
  baseCardKey: game.baseCardKey,
  opponentLeaderCardId: game.opponentLeaderCardId,
  opponentBaseCardKey: game.opponentBaseCardKey,
  format: game.format,
  isWinner: game.isWinner,
  initiative: game.hasInitiative,
  mulligan: game.hasMulligan,
  statisticsScope: game.statisticsScope,
  resumed: sql<boolean>`coalesce(${game.otherData}#>>'{crossfire,resumed}'='true',false)`,
  hasRecording: sql<boolean>`${rec.resultId} is not null`,
  partial: sql<boolean>`coalesce(${rec.metadata}->>'partial'='true',false)`,
};
const series = sql<string | null>`${rec.metadata}->>'seriesId'`;
const fields = {
  ...resultFields,
  userId: game.userId,
  matchId: game.matchId,
  series,
  excluded: game.exclude,
  updatedAt: iso(sql`${game.updatedAt} at time zone 'UTC'`),
  score: sql<unknown>`case when ${game.gameSource}='crossfire' then ${game.otherData}#>'{crossfire,match}'
    when ${game.gameSource}='karabast' then ${rec.metadata}->'match' end`,
  recordedNumber: sql<string | null>`${rec.metadata}->>'gameNumber'`,
  fromBrowser: sql<boolean>`coalesce(${game.otherData}->>'fromKarabastBrowser'='true',false)`,
  calculation: rec.statsVersion,
  countsForCounters: sql<boolean>`${countsForStatistics}`,
};
export const outcome = (winner: boolean | null) =>
  winner === null ? 'draw' : winner ? 'win' : 'loss';
export function practice(row: { statisticsScope: string; source: string; resumed: boolean }) {
  return isPracticeResult({
    statisticsScope: row.statisticsScope,
    gameSource: row.source,
    otherData: { crossfire: { resumed: row.resumed } },
  });
}
export function gameConditions(f: GameFilters) {
  return and(
    f.from ? sql`${played} >= ${f.from + 'T00:00:00Z'}::timestamptz` : undefined,
    f.to ? sql`${played} < ${f.to + 'T00:00:00Z'}::timestamptz + interval '24 hours'` : undefined,
    f.deckId ? eq(game.deckId, f.deckId) : undefined,
    f.versionId ? eq(game.deckVersionId, f.versionId) : undefined,
    f.source ? eq(game.gameSource, f.source) : undefined,
    f.format ? eq(game.format, f.format) : undefined,
    f.leaderCardId ? eq(game.leaderCardId, f.leaderCardId) : undefined,
    f.baseCardKey ? eq(game.baseCardKey, f.baseCardKey) : undefined,
    f.opponentLeaderCardId ? eq(game.opponentLeaderCardId, f.opponentLeaderCardId) : undefined,
    f.opponentBaseCardKey ? eq(game.opponentBaseCardKey, f.opponentBaseCardKey) : undefined,
    f.initiative != null ? eq(game.hasInitiative, f.initiative) : undefined,
    f.mulligan != null ? eq(game.hasMulligan, f.mulligan) : undefined,
    f.outcome === 'draw'
      ? sql`${game.isWinner} is null`
      : f.outcome
        ? eq(game.isWinner, f.outcome === 'win')
        : undefined,
    f.stage === 'pre'
      ? eq(game.gameNumber, 1)
      : f.stage === 'post'
        ? gt(game.gameNumber, 1)
        : undefined,
  );
}

const maxRows = 12_000;
// PostgreSQL creates a new tuple for every UPDATE, including corrections that
// leave updated_at unchanged. Treat the pair of transaction and tuple IDs as a
// short-lived process-local cache hint only. The public version always hashes
// the exact JSON. Include matches crossing the selected month's boundaries and
// derived rows for counter exports. Never read notes or decompress replay bytes.
export const monthStamp: PersonalDataset['stamp'] = async (
  db,
  { actor },
  { month, includeCounters },
) => {
  const start = month + '-01T00:00:00Z';
  const [stamp] = await db.execute<{
    total: number;
    related: number;
    revision: string;
    cards: number;
    rounds: number;
  }>(sql`
    with selected as (
      select g.id,g.match_id,r.metadata->>'seriesId' as series
      from game_result g left join karabast_recording r on r.result_id=g.id
      where g.user_id=${actor.userId}
        and coalesce(r.played_at,g.created_at at time zone 'UTC') >= ${start}::timestamptz
        and coalesce(r.played_at,g.created_at at time zone 'UTC') < (${start}::timestamptz at time zone 'UTC' + interval '1 month') at time zone 'UTC'
      limit ${maxRows + 1}
    ), revisions as (
      select g.id,g.xmin as gx,g.ctid as gt,r.xmin as rx,r.ctid as rt
      from game_result g left join karabast_recording r on r.result_id=g.id
      where g.user_id=${actor.userId} and (
        g.id in (select id from selected) or
        g.match_id in (select match_id from selected where match_id is not null) or
        r.metadata->>'seriesId' in (select series from selected where series is not null)
      ) limit ${2 * maxRows + 1}
    ), cards as (
      select c.result_id,c.card_id,c.xmin,c.ctid from karabast_card_stat c
        join selected s on s.id=c.result_id where ${includeCounters} limit 100001
    ), rounds as (
      select c.result_id,c.round,c.xmin,c.ctid from karabast_round_stat c
        join selected s on s.id=c.result_id where ${includeCounters} limit 50001
    )
    select (select count(*)::int from selected) as total,
      (select count(*)::int from revisions) as related,
      (select count(*)::int from cards) as cards,
      (select count(*)::int from rounds) as rounds,
      encode(sha256(convert_to(json_build_array(
        (select string_agg(r::text,',' order by r.id) from revisions r),
        (select string_agg(c::text,',' order by c.result_id,c.card_id) from cards c),
        (select string_agg(c::text,',' order by c.result_id,c.round) from rounds c)
      )::text,'UTF8')),'hex') as revision
  `);
  if (
    !stamp ||
    stamp.total > maxRows ||
    stamp.related > 2 * maxRows ||
    stamp.cards > 100000 ||
    stamp.rounds > 50000
  )
    throw new ToolFailure(
      'Too many results for this month. Omit counters or request specific games.',
      413,
    );
  return stamp.revision;
};
async function query(
  db: Database,
  userId: string,
  teamId: string | undefined,
  where: SQL | undefined,
) {
  const access = teamId
    ? and(
        inArray(
          game.userId,
          db
            .select({ userId: teamMember.userId })
            .from(teamMember)
            .where(eq(teamMember.teamId, teamId)),
        ),
        inArray(
          game.deckId,
          db.select({ deckId: teamDeck.deckId }).from(teamDeck).where(eq(teamDeck.teamId, teamId)),
        ),
      )
    : eq(game.userId, userId);
  const rows = await db
    .select(fields)
    .from(game)
    .leftJoin(rec, eq(game.id, rec.resultId))
    .where(and(access, where))
    .orderBy(desc(played), game.id)
    .limit(maxRows + 1);
  if (rows.length > maxRows)
    throw new ToolFailure('Too many results. Select a smaller date range or a specific deck.', 413);
  return rows;
}
export type Game = Awaited<ReturnType<typeof query>>[number];

function groupId(g: Game) {
  return JSON.stringify([
    g.userId,
    g.source,
    g.series ? 'karabast-browser:' + g.series : g.matchId || g.id,
  ]);
}
function summarize(group: Game[]) {
  const summary = summarizeGames(
    group.map(g => {
      const score = matchSchema.safeParse(g.score).data;
      return {
        isWinner: g.isWinner,
        crossfire:
          g.source === 'crossfire' && score
            ? { updated: Date.parse(g.updatedAt), match: score }
            : undefined,
        companion:
          g.source === 'karabast' && g.series
            ? { gameNumber: Number(g.recordedNumber ?? g.gameNumber), match: score }
            : undefined,
      };
    }),
  );
  return {
    type: summary.type,
    status: summary.status ?? 'complete',
    reason: summary.completionReason ?? null,
    outcome:
      summary.result === undefined
        ? null
        : summary.result === 3
          ? 'win'
          : summary.result === 0
            ? 'loss'
            : 'draw',
    wins: summary.finalWins,
    losses: summary.finalLosses,
    basis: summary.status ? 'reported' : 'game-counts',
  } as const;
}

export async function games(db: Database, userId: string, filters: GameFilters, teamId?: string) {
  const where = gameConditions(filters);
  const selected = await query(db, userId, teamId, where);
  const eligible = (g: Game) => !practice(g) && !g.excluded;
  const rows = selected.filter(eligible);
  const excluded = selected.length - rows.length;
  // Include earlier/later games in a selected match when computing its outcome.
  // Never bring their individual data into a filtered export or game record.
  const groups = new Map<string, Game[]>();
  const others = new Map(rows.map(g => [g.id, g]));
  if (where && rows.length) {
    const matches = [...new Set(rows.flatMap(r => (r.matchId ? [r.matchId] : [])))];
    const seriesIds = [...new Set(rows.flatMap(r => (r.series ? [r.series] : [])))];
    const grouped = or(
      matches.length ? inArray(game.matchId, matches) : undefined,
      seriesIds.length ? inArray(series, seriesIds) : undefined,
    );
    if (grouped)
      for (const g of await query(db, userId, teamId, grouped))
        if (eligible(g)) others.set(g.id, g);
  }
  for (const g of others.values()) {
    const key = groupId(g);
    const group = groups.get(key) ?? [];
    group.push(g);
    groups.set(key, group);
  }
  const scores = new Map([...groups].map(([key, group]) => [key, summarize(group)]));
  const results = rows.map(g => {
    const key = groupId(g);
    const data = {
      gameKey: signature('game-v1', [g.userId, g.source, g.gameId]),
      matchKey: signature('match-v1', key),
      playedAt: g.playedAt,
      updatedAt: g.updatedAt,
      source: g.source,
      format: g.format,
      deckId: g.deckId,
      versionId: g.versionId,
      gameNumber: g.gameNumber,
      stage: g.gameNumber == null ? 'unknown' : g.gameNumber === 1 ? 'pre' : 'post',
      leaderCardId: g.leaderCardId,
      baseCardKey: g.baseCardKey,
      opponentLeaderCardId: g.opponentLeaderCardId,
      opponentBaseCardKey: g.opponentBaseCardKey,
      initiative: g.initiative,
      mulligan: g.mulligan,
      outcome: outcome(g.isWinner),
      match: scores.get(key)!,
    };
    return { row: g, data };
  });
  return { results, excluded };
}
export type Result = Awaited<ReturnType<typeof games>>['results'][number];
