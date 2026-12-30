import { z } from 'zod';
import type { Database } from '../../server/lib/creators/types.ts';
import { defineTool, readOnly, type ToolContext } from '../tools/definition.ts';
import { ToolFailure } from '../tools/results.ts';
import { pageRows, pager, pagination, readSnapshot, versionId } from '../data.ts';
import { eventIndex, searchInput, searchTournamentDecks } from './search.ts';
import { readEvent, type EventSnapshot } from './library.ts';
import {
  breakdown,
  breakdownInput,
  matchupInput,
  matchups,
  popularity,
  popularityInput,
  sampleInput,
} from './metrics.ts';

const resultInput = z.strictObject({
  tournamentId: z.guid().toLowerCase(),
  section: z.enum(['standings', 'lists', 'matches', 'bracket']).default('standings'),
  version: versionId.optional(),
  ...pagination,
});
const access = { scopes: ['tournaments:read'], annotations: readOnly } as const;
async function sample(tx: Database, input: z.infer<typeof sampleInput>, origin: string) {
  const index = await eventIndex(tx, input, origin);
  const events: EventSnapshot[] = [];
  let bytes = 0;
  for (const event of index.slice(0, input.eventLimit)) {
    const loaded = await readEvent(tx, event);
    bytes += loaded.bytes;
    if (bytes > 40_000_000)
      throw new ToolFailure('Narrow the event sample to analyze fewer lists.', 413);
    events.push(loaded);
  }
  const {
    cursor: _,
    limit: __,
    ...filters
  } = input as typeof input & { cursor?: string; limit?: number };
  return {
    events,
    basis: {
      calculationVersion: 1,
      filters,
      qualifyingEvents: index.length,
      sampledEvents: events.length,
      sources: events.map(({ event, version, coverage }) => ({
        tournamentId: event.tournamentId,
        url: event.url,
        version,
        coverage,
      })),
    },
  };
}
export function createTournamentTools(db: Database) {
  function analyze<I extends z.infer<typeof sampleInput>, R extends object>(
    input: I,
    ctx: ToolContext,
    run: (events: EventSnapshot[], input: I) => R,
  ) {
    return readSnapshot(db, async tx => {
      const { events, basis } = await sample(tx, input, ctx.websiteOrigin);
      return { ...basis, ...run(events, input) };
    });
  }
  function ranked<
    I extends z.infer<typeof sampleInput> & { limit: number; cursor?: string },
    R extends object,
    T,
  >(
    kind: string,
    input: I,
    ctx: ToolContext,
    run: (events: EventSnapshot[], input: I) => R,
    rows: (result: R) => T[],
  ) {
    return analyze(input, ctx, (events, filters) => {
      const { cursor, limit, ...selection } = filters;
      const result = run(events, filters);
      const position = pager(ctx.actor, [kind, selection, events.map(e => e.version)], cursor);
      const { items, ...page } = pageRows(rows(result), limit, position);
      return { result, items, ...page };
    });
  }
  return [
    defineTool({
      name: 'search_tournament_decks',
      ...access,
      description:
        'Find recent public deck lists in finalized imported events, newest first. Use maxPlacement 1 for winning lists. Both leader slots are searched. Filter cards by board and minimum copies, or exclude them. Set publishedOnly false to include public standings without lists.',
      inputSchema: searchInput,
      execute: (input, ctx) => readSnapshot(db, tx => searchTournamentDecks(tx, input, ctx)),
      count: data => data.decks.length,
    }),
    defineTool({
      name: 'get_tournament_results',
      ...access,
      description:
        'Get an imported event, coverage and one paginated section. Join public boards to standings by deckId. Reuse version and cursor to pin pages. An incomplete bracket is left empty.',
      inputSchema: resultInput,
      execute: (input, { actor, websiteOrigin }) =>
        readSnapshot(db, async tx => {
          const [event] = await eventIndex(
            tx,
            { tournamentIds: [input.tournamentId] },
            websiteOrigin,
          );
          if (!event) throw new ToolFailure('Imported tournament not found.', 404);
          const snapshot = await readEvent(tx, event);
          const { coverage, version } = snapshot;
          if (input.version && input.version !== version)
            throw new ToolFailure('This event changed. Refresh the snapshot.', 409);
          const page = pager(
            actor,
            ['results', input.tournamentId, input.section, version],
            input.cursor,
          );
          return {
            event,
            coverage,
            version,
            section: input.section,
            ...pageRows<object>(snapshot[input.section], input.limit, page),
          };
        }),
      count: data => data.items.length,
    }),
    defineTool({
      name: 'get_meta_breakdown',
      ...access,
      description:
        'Count leaders, pairs, normalized bases or leader/base combinations in recent imported standings. Compare field share, top placements and conversion. Rates use fractions, with unknowns and coverage shown.',
      inputSchema: breakdownInput.extend(pagination),
      execute: async (input, ctx) => {
        const { result, items, ...page } = await ranked(
          'meta',
          input,
          ctx,
          breakdown,
          r => r.groups,
        );
        return { ...page, ...result, groups: items };
      },
      count: data => data.groups.length,
    }),
    defineTool({
      name: 'get_matchup_stats',
      ...access,
      description:
        'Measure distinct public tournament matches and recorded game scores from one leader’s side. Filter the opponent, exclude mirrors or remove draws from win-rate denominators. Reports exclusions and small samples.',
      inputSchema: matchupInput,
      execute: (input, ctx) => analyze(input, ctx, matchups),
      count: data => data.matches.wins + data.matches.draws + data.matches.losses,
    }),
    defineTool({
      name: 'get_card_popularity',
      ...access,
      description:
        'Rank cards in published lists from recent imported events. Show main and side inclusion, total copies and average copies per including list. Combined inclusion counts one list once. Rates use fractions.',
      inputSchema: popularityInput.extend(pagination),
      execute: async (input, ctx) => {
        const { result, items, ...page } = await ranked(
          'popularity',
          input,
          ctx,
          popularity,
          r => r.cards,
        );
        return { ...page, ...result, cards: items };
      },
      count: data => data.cards.length,
    }),
  ] as const;
}
