import { z } from 'zod';
import { getBaseKey } from '../../shared/lib/basicBases.ts';
import { logicalId } from '../data.ts';
import { eventFilters, sideFilter } from './search.ts';
import type { EventSnapshot, PublicMatch, Standing } from './library.ts';

export const sampleInput = eventFilters.extend({
  eventLimit: z
    .number()
    .int()
    .min(1)
    .max(25)
    .default(10)
    .describe('Most recent qualifying events. Use tournamentIds to fix the sample.'),
});
export const breakdownInput = sampleInput.extend({
  groupBy: z.enum(['leader', 'pair', 'base', 'leader-base']).default('leader'),
  top: z.number().int().min(1).max(1024).default(8),
});
export const popularityInput = sampleInput.extend({
  ...sideFilter.shape,
  maxPlacement: z.number().int().positive().optional(),
  cardIds: z.array(logicalId).min(1).max(100).optional(),
});
export const matchupInput = sampleInput.extend({
  side: sideFilter.extend({ leaderCardId: logicalId }),
  opponent: sideFilter.optional(),
  includeMirrors: z.boolean().default(true),
  draws: z.enum(['include', 'exclude']).default('include'),
});
type Side = z.infer<typeof sideFilter>;
const leaders = (row: Standing) =>
  [row.leaderCardId, row.secondLeaderCardId].filter((v): v is string => !!v).sort();
function matches(row: Standing, filter?: Side) {
  if (!filter) return true;
  const pair = leaders(row);
  return (
    (!filter.leaderCardId || pair.includes(filter.leaderCardId)) &&
    (!filter.secondLeaderCardId || pair.includes(filter.secondLeaderCardId)) &&
    (!filter.baseCardId || row.baseCardId === filter.baseCardId)
  );
}
const rate = (n: number, d: number) => (d ? n / d : null);
export function breakdown(events: EventSnapshot[], input: z.infer<typeof breakdownInput>) {
  const groups = new Map<
    string,
    { key: string; entries: number; placed: number; top: number; published: number }
  >();
  let total = 0,
    top = 0;
  for (const event of events)
    for (const row of event.standings) {
      total++;
      const pair = leaders(row);
      const base = getBaseKey(row.baseCardId) || 'unknown';
      const keys =
        input.groupBy === 'base'
          ? [base]
          : input.groupBy === 'leader-base'
            ? [(pair.join('+') || 'unknown') + '/' + base]
            : input.groupBy === 'leader' && pair.length
              ? [...new Set(pair)]
              : [pair.join('+') || 'unknown'];
      const placed = row.placement !== null && row.placement > 0;
      const qualified = placed && row.placement! <= input.top;
      if (qualified) top++;
      for (const key of keys) {
        const group = groups.get(key) ?? { key, entries: 0, placed: 0, top: 0, published: 0 };
        group.entries++;
        if (placed) group.placed++;
        if (qualified) group.top++;
        if (row.listAvailable) group.published++;
        groups.set(key, group);
      }
    }
  return {
    fieldEntries: total,
    topEntries: top,
    definition:
      'All imported standings, including unknown lineups. Each leader in a pair counts. Conversion uses placed entries. Basic bases are grouped by their SWUBase key.',
    groups: [...groups.values()]
      .map(g => ({
        ...g,
        share: rate(g.entries, total),
        topShare: rate(g.top, top),
        conversion: rate(g.top, g.placed),
        smallSample: g.entries < 10,
      }))
      .sort((a, b) => b.entries - a.entries || a.key.localeCompare(b.key)),
  };
}

export function popularity(events: EventSnapshot[], input: z.infer<typeof popularityInput>) {
  const amounts = new Map<
    string,
    {
      cardId: string;
      lists: number;
      mainLists: number;
      sideLists: number;
      mainCopies: number;
      sideCopies: number;
    }
  >();
  let eligible = 0,
    unpublished = 0;
  const blank = (cardId: string) => ({
    cardId,
    lists: 0,
    mainLists: 0,
    sideLists: 0,
    mainCopies: 0,
    sideCopies: 0,
  });
  for (const id of input.cardIds ?? []) amounts.set(id, blank(id));
  for (const event of events) {
    const byId = new Map(event.lists.map(l => [l.deckId, l]));
    for (const row of event.standings) {
      if (
        !matches(row, input) ||
        (input.maxPlacement && (!row.placement || row.placement > input.maxPlacement))
      )
        continue;
      const list = row.deckId && byId.get(row.deckId);
      if (!list) {
        unpublished++;
        continue;
      }
      eligible++;
      const seen = new Set<string>();
      for (const { cardId, board, quantity } of list.cards) {
        if (input.cardIds && !amounts.has(cardId)) continue;
        const item = amounts.get(cardId) ?? blank(cardId);
        if (!seen.has(cardId)) item.lists++;
        seen.add(cardId);
        if (board === 1) {
          item.mainLists++;
          item.mainCopies += quantity;
        } else {
          item.sideLists++;
          item.sideCopies += quantity;
        }
        amounts.set(cardId, item);
      }
    }
  }
  return {
    publishedLists: eligible,
    unpublished,
    smallSample: eligible < 10,
    cards: [...amounts.values()]
      .map(item => ({
        ...item,
        copies: item.mainCopies + item.sideCopies,
        inclusion: rate(item.lists, eligible),
        mainInclusion: rate(item.mainLists, eligible),
        sideInclusion: rate(item.sideLists, eligible),
        copiesPerIncludingList: rate(item.mainCopies + item.sideCopies, item.lists),
      }))
      .sort((a, b) => b.lists - a.lists || b.copies - a.copies || a.cardId.localeCompare(b.cardId)),
  };
}

function record() {
  return { wins: 0, losses: 0, draws: 0 };
}
function add(r: ReturnType<typeof record>, match: PublicMatch, flip: boolean, game: boolean) {
  if (game) {
    r.wins += flip ? match.gameLose : match.gameWin;
    r.losses += flip ? match.gameWin : match.gameLose;
    r.draws += match.gameDraw;
  } else if (match.result === 1) r.draws++;
  else if ((match.result === 3) !== flip) r.wins++;
  else r.losses++;
}
export function matchups(events: EventSnapshot[], input: z.infer<typeof matchupInput>) {
  const total = record(),
    games = record();
  const excluded = { byes: 0, unknown: 0, duplicates: 0, filtered: 0, mirrors: 0, invalid: 0 };
  const versus = new Map<string, ReturnType<typeof record>>();
  let mirrors = 0,
    ambiguous = 0,
    missingScores = 0;
  for (const event of events) {
    const lookup = new Map(event.standings.map(row => [row.deckId, row]));
    const seen = new Set<string>();
    for (const m of event.matches) {
      if (m.isBye) {
        excluded.byes++;
        continue;
      }
      const a = m.p1DeckId && lookup.get(m.p1DeckId),
        b = m.p2DeckId && lookup.get(m.p2DeckId);
      if (!a || !b || !a.leaderCardId || !b.leaderCardId || a === b) {
        excluded.unknown++;
        continue;
      }
      if (
        ![0, 1, 3].includes(m.result) ||
        Math.min(m.gameWin, m.gameLose, m.gameDraw) < 0 ||
        ([3, 4].includes(event.event.formatId) && m.result === 0 && m.gameWin + m.gameLose === 0)
      ) {
        excluded.invalid++;
        continue;
      }
      const key = [m.round, ...[a.deckId, b.deckId].sort()].join('/');
      if (seen.has(key)) {
        excluded.duplicates++;
        continue;
      }
      seen.add(key);
      const forward = matches(a, input.side) && matches(b, input.opponent),
        reverse = matches(b, input.side) && matches(a, input.opponent);
      if (!forward && !reverse) {
        excluded.filtered++;
        continue;
      }
      const mirror = leaders(a).join('+') === leaders(b).join('+');
      if (mirror) {
        mirrors++;
        if (!input.includeMirrors) {
          excluded.mirrors++;
          continue;
        }
      }
      const flip = !forward;
      if (forward && reverse) ambiguous++;
      const groupKey = leaders(flip ? a : b).join('+');
      const group = versus.get(groupKey) ?? record();
      add(group, m, flip, false);
      versus.set(groupKey, group);
      add(total, m, flip, false);
      if (m.gameWin + m.gameLose + m.gameDraw === 0) missingScores++;
      else add(games, m, flip, true);
    }
  }
  const summarize = (r: ReturnType<typeof record>) => {
    const denominator = r.wins + r.losses + (input.draws === 'include' ? r.draws : 0);
    return { ...r, denominator, winRate: rate(r.wins, denominator), smallSample: denominator < 10 };
  };
  return {
    matches: summarize(total),
    games: summarize(games),
    mirrors,
    ambiguous,
    missingScores,
    excluded,
    orientation:
      'One result per event, round and unordered deck pair. When both sides qualify, use the first recorded seat. Exclude mirrors for directional comparisons.',
    opponents: [...versus]
      .map(([leader, r]) => ({ leader, ...summarize(r) }))
      .sort((a, b) => b.denominator - a.denominator || a.leader.localeCompare(b.leader)),
  };
}
