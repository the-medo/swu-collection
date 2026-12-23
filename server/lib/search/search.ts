import {
  and,
  asc,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  min,
  or,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';
import type { z } from 'zod';
import type {
  SearchGroup,
  SearchParams,
  SearchResponse,
  searchQuery,
} from '../../../shared/types/search.ts';
import { db } from '../../db';
import { city, venue, locationMatch, matchRank, nameMatch } from './matching.ts';
import { user } from '../../db/schema/auth-schema.ts';
import { deck } from '../../db/schema/deck.ts';
import { meta } from '../../db/schema/meta.ts';
import { tournament as event } from '../../db/schema/tournament.ts';
import { tournamentDeck as entry } from '../../db/schema/tournament_deck.ts';
import { deckCardConditions, hasMainDeck, publicDeck } from './deckCriteria.ts';

const nickname = entry.meleePlayerUsername;
const displayNickname = sql<string>`btrim(${nickname})`;

function eventConditions(s: SearchParams) {
  return and(
    s.eventId ? eq(event.id, s.eventId) : undefined,
    s.event ? locationMatch(s.event) : undefined,
    s.place ? locationMatch(s.place) : undefined,
    s.country ? eq(event.location, s.country) : undefined,
    s.eventType ? eq(event.type, s.eventType) : undefined,
    s.attendance ? gte(event.attendance, s.attendance) : undefined,
    s.from ? gte(event.date, new Date(s.from)) : undefined,
    s.until ? lte(event.date, new Date(s.until)) : undefined,
    s.season
      ? inArray(event.meta, db.select({ id: meta.id }).from(meta).where(eq(meta.season, s.season)))
      : undefined,
  );
}

function entryConditions(s: SearchParams) {
  return and(
    s.top ? and(gte(entry.placement, 1), lte(entry.placement, s.top)) : undefined,
    s.player
      ? s.exactPlayer
        ? eq(displayNickname, s.player)
        : nameMatch(nickname, s.player)
      : undefined,
  );
}

function ordering(s: SearchParams, name: SQLWrapper, recent: SQLWrapper, placement?: SQLWrapper) {
  if (s.orderBy === 'name') return [asc(name)];
  if (s.orderBy === 'placement' && placement)
    return [sql`${placement} asc nulls last`, desc(recent)];
  if (s.orderBy === 'recent' || !s.q) return [desc(recent)];
  const rank = matchRank(name, s.q);
  return rank ? [rank, desc(recent)] : [desc(recent)];
}

type Page = { limit: number; offset: number };

async function tournaments(s: SearchParams, page: Page) {
  const byParticipant = !!(s.player || s.top);
  const history = !!(s.player && s.exactPlayer);
  // A nickname can have multiple standings at one event. Pick one whole row so
  // its deck and record always belong to the placement we display.
  const participants = db
    .selectDistinctOn([entry.tournamentId], {
      id: entry.tournamentId,
      placement: entry.placement,
      wins: entry.recordWin,
      losses: entry.recordLose,
      draws: entry.recordDraw,
      deckId: sql<string | null>`case when ${hasMainDeck} then ${deck.id} end`.as('published_deck'),
      leader: deck.leaderCardId1,
      secondLeader: deck.leaderCardId2,
      base: deck.baseCardId,
    })
    .from(entry)
    .innerJoin(deck, eq(deck.id, entry.deckId))
    .where(and(publicDeck, entryConditions(s)))
    .orderBy(entry.tournamentId, asc(entry.placement), entry.deckId)
    .as('participants');
  const results = db
    .select({
      id: event.id,
      name: event.name,
      eventType: event.type,
      location: event.location,
      city,
      venue,
      date: sql<string>`${event.date}::text`,
      attendance: event.attendance,
      format: event.format,
      placement: byParticipant ? participants.placement : sql<null>`null`,
      ...(history && {
        appearance: {
          wins: participants.wins,
          losses: participants.losses,
          draws: participants.draws,
          deckId: participants.deckId,
          leader: participants.leader,
          secondLeader: participants.secondLeader,
          base: participants.base,
        },
      }),
    })
    .from(event)
    .$dynamic();
  if (byParticipant) results.innerJoin(participants, eq(event.id, participants.id));
  return results
    .where(
      and(
        eventConditions(s),
        byParticipant ? eq(event.imported, true) : undefined,
        s.format ? eq(event.format, s.format) : undefined,
        s.q ? locationMatch(s.q) : undefined,
      ),
    )
    .orderBy(
      ...(s.orderBy === 'attendance'
        ? [desc(event.attendance)]
        : ordering(s, event.name, event.date, byParticipant ? participants.placement : undefined)),
      asc(event.id),
    )
    .limit(page.limit)
    .offset(page.offset);
}

async function players(s: SearchParams, page: Page) {
  const latest = sql<string>`max(${event.date})::text`;
  const best = min(entry.placement);
  return db
    .select({
      name: displayNickname,
      events: countDistinct(event.id),
      latest,
      best,
    })
    .from(entry)
    .innerJoin(event, eq(event.id, entry.tournamentId))
    .innerJoin(deck, eq(deck.id, entry.deckId))
    .where(
      and(
        publicDeck,
        eq(event.imported, true),
        eventConditions(s),
        entryConditions(s),
        s.format ? eq(event.format, s.format) : undefined,
        sql`${displayNickname} <> ''`,
        s.q ? nameMatch(nickname, s.q) : undefined,
      ),
    )
    .groupBy(displayNickname)
    .orderBy(...ordering(s, displayNickname, latest, best), asc(displayNickname))
    .limit(page.limit)
    .offset(page.offset);
}

async function profiles(s: SearchParams, page: Page) {
  if (!s.q || s.q.length < 2 || eventConditions(s) || s.format || s.top || s.player) return [];
  return db
    .select({ id: user.id, name: user.displayName })
    .from(user)
    .where(nameMatch(user.displayName, s.q))
    .orderBy(
      ...ordering(
        { ...s, orderBy: s.orderBy === 'name' ? 'name' : undefined },
        user.displayName,
        user.displayName,
      ),
      asc(user.id),
    )
    .limit(page.limit)
    .offset(page.offset);
}

async function decks(s: z.infer<typeof searchQuery>, page: Page) {
  const tournamentFilters = eventConditions(s);
  const participantFilters = entryConditions(s);
  const date = sql<string>`coalesce(${event.date}, ${deck.updatedAt}::date)::text`;
  // Two-letter substrings have no trigrams. Keep suggestions on the updated_at index
  // while the user is typing, and use full relevance ranking on the results page.
  const sort = s.quick && s.q && s.q.length < 3 && !s.orderBy ? { ...s, q: undefined } : s;
  const cards = deckCardConditions(s);
  const run = (connection: Pick<typeof db, 'select'>) =>
    connection
      .select({
        id: deck.id,
        name: deck.name,
        leader: deck.leaderCardId1,
        secondLeader: deck.leaderCardId2,
        base: deck.baseCardId,
        format: deck.format,
        date,
        author: sql<string>`coalesce(nullif(${displayNickname}, ''), ${user.displayName})`,
        placement: entry.placement,
        event: event.name,
        eventId: event.id,
        eventLocation: event.location,
        eventAttendance: event.attendance,
      })
      .from(deck)
      .innerJoin(user, eq(user.id, deck.userId))
      .leftJoin(entry, eq(entry.deckId, deck.id))
      .leftJoin(event, eq(event.id, entry.tournamentId))
      .where(
        and(
          publicDeck,
          or(isNull(entry.deckId), and(eq(event.imported, true), hasMainDeck)),
          tournamentFilters || participantFilters ? isNotNull(entry.deckId) : undefined,
          tournamentFilters,
          participantFilters,
          s.q ? nameMatch(deck.name, s.q) : undefined,
          s.format ? eq(deck.format, s.format) : undefined,
          s.leader
            ? or(eq(deck.leaderCardId1, s.leader), eq(deck.leaderCardId2, s.leader))
            : undefined,
          s.base ? eq(deck.baseCardId, s.base) : undefined,
          cards,
        ),
      )
      .orderBy(
        ...ordering(sort, deck.name, deck.updatedAt, entry.placement),
        asc(entry.placement),
        asc(deck.id),
        asc(event.id),
      )
      .limit(page.limit)
      .offset(page.offset);

  if (!cards) return run(db);
  // Avoid JIT overhead and bound expensive combinations. Both settings expire at
  // transaction end, including when a statement is cancelled.
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT set_config('jit', 'off', true), set_config('statement_timeout', '5s', true)`,
    );
    return run(tx);
  });
}

export async function search(s: z.infer<typeof searchQuery>): Promise<SearchResponse> {
  const scope = s.scope ?? 'all';
  const size = s.quick ? 3 : scope === 'all' ? 5 : 20;
  const page = {
    limit: size + 1,
    offset: s.quick || scope === 'all' ? 0 : ((s.p ?? 1) - 1) * size,
  };
  const groups: Promise<SearchGroup>[] = [];
  if (scope === 'all' || scope === 'tournaments')
    groups.push(
      tournaments(s, page).then(rows => ({
        kind: 'tournaments',
        items: rows.slice(0, size).map(row => ({ ...row, kind: 'tournaments' as const })),
        more: rows.length > size,
      })),
    );
  if (scope === 'all' || scope === 'players') {
    groups.push(
      players(s, page).then(rows => ({
        kind: 'players',
        items: rows.slice(0, size).map(row => ({ ...row, kind: 'players' as const })),
        more: rows.length > size,
      })),
    );
    groups.push(
      profiles(s, page).then(rows => ({
        kind: 'profiles',
        items: rows.slice(0, size).map(row => ({ ...row, kind: 'profiles' as const })),
        more: rows.length > size,
      })),
    );
  }
  if (scope === 'all' || scope === 'decks')
    groups.push(
      decks(s, page).then(rows => ({
        kind: 'decks',
        items: rows.slice(0, size).map(row => ({ ...row, kind: 'decks' as const })),
        more: rows.length > size,
      })),
    );
  const [results, eventRows] = await Promise.all([
    Promise.all(groups),
    s.eventId ? db.select({ name: event.name }).from(event).where(eq(event.id, s.eventId)) : [],
  ]);
  return { groups: results, eventName: eventRows[0]?.name };
}
