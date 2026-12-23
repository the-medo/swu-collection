import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  lt,
  lte,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db';
import { countsForStatistics } from './derived.ts';
import { format } from '../../db/schema/format.ts';
import { meta } from '../../db/schema/meta.ts';
import { gameResult as game } from '../../db/schema/game_result.ts';
import {
  karabastRecording as rec,
  recordingCard as card,
  recordingRound as round,
} from '../../db/schema/karabast_recording.ts';
import { calculationVersion } from './statistics.ts';

export const statisticsQuery = z.object({
  period: z.enum(['meta', 'set', 'all']).default('meta'),
  stage: z.enum(['all', 'pre', 'post']).default('all'),
  versionId: z.guid().optional(),
});
type Query = z.infer<typeof statisticsQuery>;
type Period = { name: string; date: string; set: string; formatName: string | null };

// An erratum or ban may start a new meta without starting a new set.
// Dates are UTC, and the game start is independent of upload/retry time.
export function currentWindows(periods: Period[], period: Query['period']) {
  const windows = new Map<string, { name: string; start: string }>();
  if (period === 'all') return windows;
  for (const entry of periods) {
    const type = entry.formatName === 'Sealed play' ? 'limited' : entry.formatName?.toLowerCase();
    if (!type) continue;
    const window = windows.get(type);
    const name = period === 'meta' ? entry.name : entry.set;
    if (!window) windows.set(type, { name, start: entry.date });
    else if (period === 'set' && window.name === entry.set) window.start = entry.date;
  }
  return windows;
}
const mean = (field: SQLWrapper) => sql<number | null>`round(avg(${field}),2)::float8`;
const total = (field: SQLWrapper) => sql<number | null>`sum(${field})::float8`;

export async function deckStatistics(userId: string, deckId: string, query: Query) {
  return db.transaction(
    async tx => {
      const today = new Date().toISOString().slice(0, 10);
      const periods =
        query.period === 'all'
          ? []
          : await tx
              .select({ name: meta.name, date: meta.date, set: meta.set, formatName: format.name })
              .from(meta)
              .innerJoin(format, eq(format.id, meta.format))
              .where(lte(meta.date, today))
              .orderBy(desc(meta.date), desc(meta.id));
      const windows = currentWindows(periods, query.period);
      let dates: SQL | undefined;
      if (query.period !== 'all') {
        dates =
          or(
            ...Array.from(windows, ([name, window]) =>
              and(eq(game.format, name), gte(rec.playedAt, new Date(window.start + 'T00:00:00Z'))),
            ),
          ) ?? sql`false`;
      }
      const sample = tx.$with('sample').as(
        tx
          .select({ resultId: rec.resultId, format: game.format })
          .from(game)
          .innerJoin(rec, eq(game.id, rec.resultId))
          .where(
            and(
              eq(game.userId, userId),
              eq(game.deckId, deckId),
              eq(game.gameSource, 'karabast'),
              eq(game.statisticsScope, 'standard'),
              eq(game.exclude, false),
              countsForStatistics,
              eq(rec.statsVersion, calculationVersion),
              sql`${rec.metadata}->>'partial'='false'`,
              dates,
              query.versionId ? eq(game.deckVersionId, query.versionId) : undefined,
              query.stage === 'pre'
                ? eq(game.gameNumber, 1)
                : query.stage === 'post'
                  ? gt(game.gameNumber, 1)
                  : undefined,
              query.period === 'all'
                ? undefined
                : lt(rec.playedAt, new Date(Date.parse(today) + 86400000)),
            ),
          ),
      );
      const groups = await tx
        .with(sample)
        .select({ format: sample.format, games: count() })
        .from(sample)
        .groupBy(sample.format);
      const cards = await tx
        .with(sample)
        .select({
          cardId: card.cardId,
          games: count(),
          mainGames: sql<number>`count(*) filter(where ${card.copies}>0)::int`,
          copies: total(card.copies),
          sideboard: total(card.sideboard),
          drawn: total(card.drawn),
          played: total(card.played),
          resourced: total(card.resourced),
          firstPlayed: mean(card.firstPlayed),
          attacks: total(card.attacks),
          abilities: total(card.abilities),
          damage: total(card.damage),
          paid: total(card.paid),
          boardedIn: total(card.boardedIn),
          boardedOut: total(card.boardedOut),
        })
        .from(sample)
        .innerJoin(card, eq(card.resultId, sample.resultId))
        .groupBy(card.cardId)
        .orderBy(desc(total(card.played)), asc(card.cardId));
      const rounds = await tx
        .with(sample)
        .select({
          round: round.round,
          games: count(),
          baseHp: mean(round.baseHp),
          opponentHp: mean(round.opponentHp),
          hand: mean(round.hand),
          resources: mean(round.resources),
          ready: mean(round.ready),
          actions: mean(round.actions),
          opponentActions: mean(round.opponentActions),
          durationMs: mean(round.durationMs),
        })
        .from(sample)
        .innerJoin(round, eq(round.resultId, sample.resultId))
        .groupBy(round.round)
        .orderBy(asc(round.round));
      return {
        calculationVersion,
        games: groups.reduce((n, g) => n + g.games, 0),
        groups: groups.map(g => ({ ...g, window: windows.get(g.format ?? '') ?? null })),
        cards,
        rounds,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
