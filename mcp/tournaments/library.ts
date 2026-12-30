import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../server/lib/creators/types.ts';
import { tournamentDeck as entry } from '../../server/db/schema/tournament_deck.ts';
import { tournamentMatch as match } from '../../server/db/schema/tournament_match.ts';
import { deck } from '../../server/db/schema/deck.ts';
import { deckCard } from '../../server/db/schema/deck_card.ts';
import { orderedBracketRounds, roundName } from '../../shared/lib/tournamentBracket.ts';
import { sha256 } from '../data.ts';
import { ToolFailure } from '../tools/results.ts';
import { lineupColumns, publicList, standingColumns, type EventInfo } from './search.ts';

type BoardRow = { cardId: string; board: number; quantity: number };
export function encodeRows(rows: readonly object[]) {
  // A file is one JSON array in the order returned, UTF-8, no extra whitespace.
  const text = JSON.stringify(rows);
  return { version: sha256(text), bytes: Buffer.byteLength(text), count: rows.length };
}
const maxEntries = 4096,
  maxMatches = 32_768,
  maxCards = 180_000;
const maxBytes = 24 * 1024 * 1024;
const tooLarge = () =>
  new ToolFailure(
    'Tournament exceeds the supported snapshot size. Use search_tournament_decks.',
    413,
  );

// The tournament timestamp misses edits made to child rows. Check only the
// selected event, with a bounded SQL digest for each relation, before reusing a
// public snapshot. Neither private metadata nor card notes enter these digests.
async function stamp(tx: Database, id: string) {
  const [rows] = await tx.execute<{
    entries: string;
    matches: string;
    cards: string;
    players: number;
    games: number;
    copies: number;
  }>(sql`
    with standings as (
      select t.deck_id, t.placement, t.melee_player_username, t.points,
             t.record_win,t.record_lose,t.record_draw,
             d.id,d.leader_card_id_1,d.leader_card_id_2,d.base_card_id
      from tournament_deck t left join deck d
        on d.id=t.deck_id and d.public=1 and d.card_pool_id is null
      where t.tournament_id=${id} limit ${maxEntries + 1}
    ), lists as (
      select c.deck_id,c.board,c.card_id,c.quantity from standings s
      join deck_card c on c.deck_id=s.id and c.quantity>0 and c.board in (1,2)
      limit ${maxCards + 1}
    ), rounds as (
      select m.* from tournament_match m where m.tournament_id=${id} limit ${maxMatches + 1}
    )
    select
      (select count(*)::int from standings) as players,
      (select count(*)::int from lists) as copies,
      (select count(*)::int from rounds) as games,
      (select encode(sha256(convert_to(string_agg(s::text, E'\\n' order by s.deck_id),'UTF8')),'hex') from standings s) as entries,
      (select encode(sha256(convert_to(string_agg(c::text, E'\\n' order by c.deck_id,c.board,c.card_id),'UTF8')),'hex') from lists c) as cards,
      (select encode(sha256(convert_to(string_agg(m::text, E'\\n' order by m.id),'UTF8')),'hex') from rounds m) as matches
  `);
  if (!rows || rows.players > maxEntries || rows.copies > maxCards || rows.games > maxMatches)
    throw tooLarge();
  return rows;
}

async function project(tx: Database, event: EventInfo) {
  const id = event.tournamentId;
  const entries = await tx
    .select({ ...standingColumns, ...lineupColumns })
    .from(entry)
    .leftJoin(deck, and(eq(deck.id, entry.deckId), publicList))
    .where(eq(entry.tournamentId, id))
    .orderBy(asc(entry.placement), asc(entry.meleePlayerUsername), asc(entry.deckId))
    .limit(maxEntries + 1);
  const cards = await tx
    .select({
      deckId: deckCard.deckId,
      cardId: deckCard.cardId,
      board: deckCard.board,
      quantity: deckCard.quantity,
    })
    .from(entry)
    .innerJoin(deck, and(eq(deck.id, entry.deckId), publicList))
    .innerJoin(deckCard, eq(deckCard.deckId, deck.id))
    .where(
      and(eq(entry.tournamentId, id), gt(deckCard.quantity, 0), inArray(deckCard.board, [1, 2])),
    )
    .orderBy(asc(deckCard.deckId), asc(deckCard.board), asc(deckCard.cardId))
    .limit(maxCards + 1);
  const recorded = await tx
    .select()
    .from(match)
    .where(eq(match.tournamentId, id))
    .orderBy(asc(match.round), asc(match.id))
    .limit(maxMatches + 1);
  if (entries.length > maxEntries || cards.length > maxCards || recorded.length > maxMatches)
    throw tooLarge();

  const byDeck = new Map<string, BoardRow[]>();
  for (const { deckId, ...row } of cards) {
    const rows = byDeck.get(deckId) ?? [];
    rows.push(row);
    byDeck.set(deckId, rows);
  }
  const visible = new Set<string>();
  const standings = entries.map(e => {
    const listAvailable = !!e.deckId && !!byDeck.get(e.deckId)?.some(c => c.board === 1);
    if (e.deckId) visible.add(e.deckId);
    return {
      kind: 'standing' as const,
      tournamentId: id,
      ...e,
      listAvailable,
      listUnavailableReason: listAvailable ? null : 'No public main list',
      url: e.deckId ? new URL('/decks/' + e.deckId, event.url).href : null,
    };
  });
  const lists = standings.flatMap(e =>
    e.deckId && e.listAvailable
      ? [
          {
            kind: 'list' as const,
            tournamentId: id,
            deckId: e.deckId,
            cards: byDeck.get(e.deckId)!,
          },
        ]
      : [],
  );
  const publicId = (id: string | null) => (id && visible.has(id) ? id : null);
  const matches = recorded.map(m => ({
    kind: 'match' as const,
    ...m,
    p1DeckId: publicId(m.p1DeckId),
    p2DeckId: publicId(m.p2DeckId),
  }));
  const size =
    event.bracket === 'top4'
      ? 4
      : event.bracket === 'top8'
        ? 8
        : event.bracket === 'top16'
          ? 16
          : 0;
  const rounds =
    size && matches.length
      ? orderedBracketRounds(matches, size, [3, 4].includes(event.formatId))
      : [];
  // Missing knockout rounds cannot be recovered from Swiss standings.
  const bracket = rounds.every((round, i) => round.length === 2 ** (rounds.length - i - 1))
    ? rounds.map((round, i) => ({
        kind: 'bracket' as const,
        stage: roundName(i, rounds.length),
        matchIds: round.map(m => m.id),
      }))
    : [];
  const coverage = {
    attendance: event.attendance,
    standings: standings.length,
    publishedLists: lists.length,
    missingLists: standings.length - lists.length,
    matches: matches.length,
    bracketRounds: bracket.length,
  };
  const rows = [
    { kind: 'tournament' as const, ...event, coverage },
    ...standings,
    ...lists,
    ...matches,
    ...bracket,
  ];
  const file = encodeRows(rows);
  if (file.bytes > maxBytes) throw tooLarge();
  return { event, coverage, standings, lists, matches, bracket, rows, ...file };
}
export type EventSnapshot = Awaited<ReturnType<typeof project>>;
export type Standing = EventSnapshot['standings'][number];
export type PublicMatch = EventSnapshot['matches'][number];
const cache = new Map<string, EventSnapshot>();
let cacheBytes = 0;

// Call inside the same read-only repeatable-read transaction as eventIndex.
export async function readEvent(tx: Database, event: EventInfo) {
  const key = sha256(JSON.stringify([event, await stamp(tx, event.tournamentId)]));
  const cached = cache.get(key);
  if (cached) return cached;
  const data = await project(tx, event);
  // Only public results are cached, with the current access/contents checked
  // before every read. A concurrent load may already have populated this key.
  if (!cache.has(key)) {
    while (cache.size && (cacheBytes + data.bytes > maxBytes || cache.size >= 100)) {
      const oldest = cache.keys().next().value!;
      cacheBytes -= cache.get(oldest)!.bytes;
      cache.delete(oldest);
    }
    cache.set(key, data);
    cacheBytes += data.bytes;
  }
  return data;
}
