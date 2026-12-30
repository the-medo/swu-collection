import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  not,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { deck } from '../../server/db/schema/deck.ts';
import { deckCard } from '../../server/db/schema/deck_card.ts';
import { tournament as event } from '../../server/db/schema/tournament.ts';
import { tournamentDeck as entry } from '../../server/db/schema/tournament_deck.ts';
import { meta } from '../../server/db/schema/meta.ts';
import type { Database } from '../../server/lib/creators/types.ts';
import { locationMatch, nameMatch } from '../../server/lib/search/matching.ts';
import { logicalId, pager, pagination } from '../data.ts';
import { ToolFailure } from '../tools/results.ts';
import type { ToolContext } from '../tools/definition.ts';

export const eventFilters = z.strictObject({
  tournamentIds: z.array(z.guid().toLowerCase()).min(1).max(25).optional(),
  event: z.string().trim().min(2).max(100).optional().describe('Event name or location.'),
  from: z.iso.date().optional(),
  until: z.iso.date().optional(),
  country: z
    .string()
    .trim()
    .length(2)
    .toUpperCase()
    .optional()
    .describe('Two-letter country code such as FR.'),
  formatId: z.number().int().positive().optional(),
  season: z.number().int().positive().optional(),
  metaId: z.number().int().positive().optional(),
  eventType: z.string().trim().min(1).max(50).toLowerCase().optional(),
  minAttendance: z.number().int().nonnegative().optional(),
});
export type EventFilters = z.infer<typeof eventFilters>;
export const sideFilter = z.strictObject({
  leaderCardId: logicalId.optional(),
  secondLeaderCardId: logicalId.optional(),
  baseCardId: logicalId.optional(),
});
export const cardCriterion = z.strictObject({
  cardId: logicalId,
  board: z.enum(['main', 'sideboard', 'either']).default('either'),
  copies: z.number().int().min(1).max(100).default(1),
  exclude: z.boolean().default(false),
});
export const searchInput = z.strictObject({
  ...eventFilters.shape,
  ...sideFilter.shape,
  player: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Public nickname, not proof of identity.'),
  maxPlacement: z.number().int().positive().optional().describe('1 for winners, 8 for top eight.'),
  cards: z.array(cardCriterion).max(12).optional(),
  publishedOnly: z.boolean().default(true),
  ...pagination,
});
export type SearchInput = z.infer<typeof searchInput>;
export const eventColumns = {
  tournamentId: event.id,
  name: event.name,
  country: event.location,
  formatId: event.format,
  eventType: event.type,
  metaId: event.meta,
  season: meta.season,
  attendance: event.attendance,
  date: sql<string>`to_char(${event.date},'YYYY-MM-DD')`,
  bracket: event.bracketInfo,
  meleeId: event.meleeId,
};
export const standingColumns = {
  placement: entry.placement,
  player: entry.meleePlayerUsername,
  points: entry.points,
  wins: entry.recordWin,
  losses: entry.recordLose,
  draws: entry.recordDraw,
};
export const lineupColumns = {
  deckId: deck.id,
  leaderCardId: deck.leaderCardId1,
  secondLeaderCardId: deck.leaderCardId2,
  baseCardId: deck.baseCardId,
};
export function eventWhere(input: EventFilters) {
  if (input.from && input.until && input.from > input.until)
    throw new ToolFailure('Use an ordered date range.');
  return and(
    eq(event.imported, true),
    input.tournamentIds && inArray(event.id, input.tournamentIds),
    input.event ? locationMatch(input.event) : undefined,
    input.from ? gte(event.date, new Date(input.from)) : undefined,
    input.until ? lte(event.date, new Date(input.until)) : undefined,
    input.country ? eq(event.location, input.country) : undefined,
    input.formatId ? eq(event.format, input.formatId) : undefined,
    input.season ? eq(meta.season, input.season) : undefined,
    input.metaId ? eq(event.meta, input.metaId) : undefined,
    input.eventType ? eq(event.type, input.eventType) : undefined,
    input.minAttendance ? gte(event.attendance, input.minAttendance) : undefined,
  );
}

export function withEventLinks<T extends { tournamentId: string; meleeId: string | null }>(
  row: T,
  origin: string,
) {
  return {
    ...row,
    url: origin + '/tournaments/' + row.tournamentId + '/details',
    sourceUrl:
      row.meleeId && /^\d+$/.test(row.meleeId)
        ? 'https://melee.gg/Tournament/View/' + row.meleeId
        : null,
  };
}
export function eventIndex(tx: Database, input: EventFilters, origin: string, limit = 2048) {
  return tx
    .select(eventColumns)
    .from(event)
    .leftJoin(meta, eq(meta.id, event.meta))
    .where(eventWhere(input))
    .orderBy(desc(event.date), asc(event.id))
    .limit(limit + 1)
    .then(rows => {
      if (rows.length > limit)
        throw new ToolFailure(
          `More than ${limit} events. Narrow dates, country, format or season.`,
          413,
        );
      return rows.map(row => withEventLinks(row, origin));
    });
}
export type EventInfo = Awaited<ReturnType<typeof eventIndex>>[number];
export const publicList = and(eq(deck.public, 1), isNull(deck.cardPoolId));

function cardPredicate(tx: Database, filter: z.infer<typeof cardCriterion>) {
  const { cardId, board, copies } = filter;
  const assigned = tx
    .select({ deckId: deckCard.deckId })
    .from(deckCard)
    .where(
      and(
        eq(deckCard.deckId, deck.id),
        eq(deckCard.cardId, cardId),
        gt(deckCard.quantity, 0),
        board === 'either'
          ? inArray(deckCard.board, [1, 2])
          : eq(deckCard.board, board === 'main' ? 1 : 2),
      ),
    );
  const content = exists(
    copies === 1
      ? assigned
      : assigned.groupBy(deckCard.deckId).having(sql`sum(${deckCard.quantity}) >= ${copies}`),
  );
  const test =
    copies === 1 && board !== 'sideboard'
      ? or(
          content,
          sql`coalesce(${deck.leaderCardId1}=${cardId} or ${deck.leaderCardId2}=${cardId} or ${deck.baseCardId}=${cardId},false)`,
        )!
      : content;
  return filter.exclude ? not(test) : test;
}

export async function searchTournamentDecks(
  tx: Database,
  input: SearchInput,
  { actor, websiteOrigin }: ToolContext,
) {
  const { cursor, limit, ...filters } = input;
  const page = pager(actor, ['search_tournament_decks', filters], cursor);
  if (page.offset > 100_000) throw new ToolFailure('Narrow this tournament search.', 413);
  const hasMain = exists(
    tx
      .select({ id: deckCard.deckId })
      .from(deckCard)
      .where(and(eq(deckCard.deckId, deck.id), eq(deckCard.board, 1), gt(deckCard.quantity, 0))),
  );
  const leaders = [input.leaderCardId, input.secondLeaderCardId].filter((id): id is string => !!id);
  if (leaders.length === 2 && leaders[0] === leaders[1])
    throw new ToolFailure('Supply two different leaders for a pair.');
  const found = await tx
    .select({
      event: eventColumns,
      ...standingColumns,
      ...lineupColumns,
      listAvailable: sql<boolean>`${hasMain}`,
    })
    .from(entry)
    .innerJoin(event, eq(event.id, entry.tournamentId))
    .leftJoin(meta, eq(meta.id, event.meta))
    .innerJoin(deck, eq(deck.id, entry.deckId))
    .where(
      and(
        eventWhere(input),
        publicList,
        input.publishedOnly ? hasMain : undefined,
        input.maxPlacement
          ? and(gte(entry.placement, 1), lte(entry.placement, input.maxPlacement))
          : undefined,
        input.player ? nameMatch(entry.meleePlayerUsername, input.player) : undefined,
        ...leaders.map(id => or(eq(deck.leaderCardId1, id), eq(deck.leaderCardId2, id))),
        input.baseCardId ? eq(deck.baseCardId, input.baseCardId) : undefined,
        ...(input.cards ?? []).map(filter => cardPredicate(tx, filter)),
      ),
    )
    .orderBy(desc(event.date), asc(entry.placement), asc(event.id), asc(deck.id))
    .limit(limit + 1)
    .offset(page.offset);
  const decks = found.slice(0, limit).map(({ event, ...row }) => ({
    event: withEventLinks(event, websiteOrigin),
    ...row,
    url: websiteOrigin + '/decks/' + row.deckId,
  }));
  return { filters, decks, nextCursor: page.next(decks.length, found.length > limit) };
}
