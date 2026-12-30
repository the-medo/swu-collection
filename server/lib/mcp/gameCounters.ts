import { and, eq, inArray } from 'drizzle-orm';
import { gameResult } from '../../db/schema/game_result.ts';
import {
  recordingCard as card,
  recordingRound as round,
} from '../../db/schema/karabast_recording.ts';
import { calculationVersion } from '../karabast-recordings/statistics.ts';
import type { Database } from '../creators/types.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';
import type { Result } from './gameRecords.ts';

const common = ['drawn', 'resourced', 'played', 'discarded', 'activated'];
const cardFields = [
  ...common,
  'copies',
  'sideboard',
  'attacks',
  'abilities',
  'damage',
  'boardedIn',
  'boardedOut',
];
const roundFields = [
  ...common,
  'actions',
  'attacks',
  'playResourcesSpent',
  'baseHp',
  'opponentHp',
  'resources',
  'ready',
  'hand',
  'opponentActions',
  'durationMs',
];
type Counts = Record<string, number>;
type Counters = {
  cards: Record<string, Counts>;
  rounds: Record<string, Counts>;
  cardSource: 'reported' | 'companion' | null;
  roundSource: 'reported' | 'companion' | null;
  partial: boolean;
  companionEligible: boolean;
};
function project(raw: unknown, fields: string[]) {
  const entries = Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(
    ([key, n]) => fields.includes(key) && Number.isSafeInteger(n) && n >= 0,
  );
  return Object.fromEntries(entries) as Counts;
}
function reported(raw: unknown, fields: string[], isRound = false) {
  const values = Object.entries(raw && typeof raw === 'object' ? raw : {})
    .filter(([id]) => (isRound ? /^\d{1,4}$/.test(id) : id.length > 0 && id.length <= 256))
    .sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(values.map(([id, c]) => [id, project(c, fields)]));
}
const tooMany = () =>
  new ToolFailure('Too many game counters. Narrow the date range or omit counters.', 413);
export async function counters(db: Database, userId: string, results: Result[]) {
  const data = new Map<string, Counters>();
  if (!results.length) return data;
  if (results.length > 2500) throw tooMany();
  const ids: string[] = [],
    recorded: string[] = [];
  for (const { row: g } of results) {
    const companionEligible =
      g.hasRecording && !g.partial && g.countsForCounters && g.calculation === calculationVersion;
    data.set(g.id, {
      cards: Object.create(null),
      rounds: Object.create(null),
      cardSource: null,
      roundSource: null,
      partial: g.partial,
      companionEligible,
    });
    if (!g.fromBrowser) ids.push(g.id);
    if (companionEligible) recorded.push(g.id);
  }
  // The merged server result takes precedence over observations of the
  // same game. Never sum two sources for the same metric.
  if (ids.length) {
    const direct = await db
      .select({ id: gameResult.id, cards: gameResult.cardMetrics, rounds: gameResult.roundMetrics })
      .from(gameResult)
      .where(and(eq(gameResult.userId, userId), inArray(gameResult.id, ids)));
    for (const row of direct) {
      const item = data.get(row.id)!;
      item.cards = reported(row.cards, common);
      item.rounds = reported(
        row.rounds,
        [...common, 'actions', 'attacks', 'playResourcesSpent'],
        true,
      );
      if (Object.keys(item.cards).length) item.cardSource = 'reported';
      if (Object.keys(item.rounds).length) item.roundSource = 'reported';
    }
  }
  if (recorded.length) {
    const cards = await db
      .select()
      .from(card)
      .where(inArray(card.resultId, recorded))
      .orderBy(card.cardId)
      .limit(100001);
    if (cards.length > 100000) throw tooMany();
    for (const row of cards) {
      const item = data.get(row.resultId)!;
      if (item.cardSource === 'reported') continue;
      item.cardSource = 'companion';
      item.cards[row.cardId] = project(row, cardFields);
    }
    const rounds = await db
      .select()
      .from(round)
      .where(inArray(round.resultId, recorded))
      .orderBy(round.round)
      .limit(50001);
    if (rounds.length > 50000) throw tooMany();
    for (const row of rounds) {
      const item = data.get(row.resultId)!;
      if (item.roundSource === 'reported') continue;
      item.roundSource = 'companion';
      item.rounds[row.round] = project(row, roundFields);
    }
  }
  return data;
}

type Sample = { total: number; measured: number };
function aggregateCounters(sample: Counters[], kind: 'cards' | 'rounds', cardIds?: string[]) {
  const rows = new Map<string, { games: number; metrics: Record<string, Sample> }>();
  for (const item of sample) {
    for (const [id, values] of Object.entries(item[kind])) {
      if (kind === 'cards' && cardIds && !cardIds.includes(id)) continue;
      const row = rows.get(id) ?? { games: 0, metrics: {} as Record<string, Sample> };
      row.games++;
      for (const [field, n] of Object.entries(values)) {
        const metric = (row.metrics[field] ??= { total: 0, measured: 0 });
        metric.total += n;
        metric.measured++;
      }
      rows.set(id, row);
    }
  }
  return [...rows]
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([id, row]) => ({ id, ...row }));
}
export function counterReport(data: Map<string, Counters>, results: Result[], cardIds?: string[]) {
  const sample = results.map(({ row }) => data.get(row.id)!);
  const metrics = (kind: 'cards' | 'rounds') => {
    const field = kind === 'cards' ? 'cardSource' : 'roundSource';
    const sources = (['reported', 'companion'] as const)
      .map(source => {
        const group = sample.filter(item => item[field] === source);
        return { source, measured: group.length, rows: aggregateCounters(group, kind, cardIds) };
      })
      .filter(g => g.measured);
    return { unmeasured: sample.filter(item => !item[field]).length, sources };
  };
  return {
    games: results.length,
    partial: sample.filter(item => item.partial).length,
    companionEligible: sample.filter(item => item.companionEligible).length,
    cards: metrics('cards'),
    rounds: metrics('rounds'),
  };
}
