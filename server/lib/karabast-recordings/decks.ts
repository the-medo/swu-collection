import {
  count,
  isNull,
  type SQL,
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  lte,
  max,
  or,
  sql,
} from 'drizzle-orm';
import { versionForList } from './selection.ts';
import { versionCards, versionMetadata } from '../decks/versionState.ts';
import { db } from '../../db';
import { deckVersion } from '../../db/schema/deck_version.ts';
import { deck } from '../../db/schema/deck.ts';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deckFolder, deckFolderDeck } from '../../db/schema/deck_folder.ts';
import { format } from '../../db/schema/format.ts';
import { gameResult } from '../../db/schema/game_result.ts';
import { meta } from '../../db/schema/meta.ts';
import { tournament } from '../../db/schema/tournament.ts';
import { tournamentMatch as match } from '../../db/schema/tournament_match.ts';
import { bracketWinner, orderedBracketRounds } from '../../../shared/lib/tournamentBracket.ts';
import { tournamentDeck } from '../../db/schema/tournament_deck.ts';
import { userDeckFavorite } from '../../db/schema/user_deck_favorite.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { selectDefaultVariant } from '../cards/selectDefaultVariant.ts';
import { deckReadAccess } from '../decks/deckFolderAccess.ts';
import { readDecks } from '../decks/deckReferences.ts';
import { createDeckJsonExport } from '../decks/deckExport.ts';
import { getDeckFolderDescendants, getDeckFolderPath } from '../../../shared/lib/deckFolders.ts';
import { deckPageSize, type DeckPage, type DeckQuery } from '../../../shared/karabast/decks.ts';
import type {
  CutBracket,
  DeckChoice,
  DeckLibrary,
  TopCut,
  TournamentLibrary,
} from '../../../shared/karabast/decks.ts';

type Catalog = Awaited<ReturnType<typeof getMergedCardList>>;
function front(catalog: Catalog, id: string | null) {
  const card = id ? catalog[id] : undefined;
  return card?.variants[selectDefaultVariant(card) ?? '']?.image.front ?? null;
}

async function choices(userId: string, where: SQL, page?: DeckQuery): Promise<DeckChoice[]> {
  const query = db
    .select({
      id: deck.id,
      owner: deck.userId,
      name: deck.name,
      leader: deck.leaderCardId1,
      second: deck.leaderCardId2,
      base: deck.baseCardId,
      format: format.name,
      folderId: deckFolder.id,
      favorite: userDeckFavorite.deckId,
    })
    .from(deck)
    .innerJoin(format, eq(format.id, deck.format))
    .leftJoin(
      userDeckFavorite,
      and(eq(userDeckFavorite.deckId, deck.id), eq(userDeckFavorite.userId, userId)),
    )
    .leftJoin(deckFolderDeck, eq(deckFolderDeck.deckId, deck.id))
    .leftJoin(
      deckFolder,
      and(eq(deckFolder.id, deckFolderDeck.folderId), eq(deckFolder.userId, userId)),
    )
    .where(where)
    // Keep an older selection on page one without downloading preceding pages.
    .orderBy(
      ...(page?.lastUsed ? [desc(eq(deck.id, page.lastUsed))] : []),
      desc(deck.updatedAt),
      asc(deck.id),
    );
  const [rows, catalog] = await Promise.all([
    page ? query.limit(deckPageSize + 1).offset(page.offset) : query,
    getMergedCardList(),
  ]);
  return rows.map(row => {
    const leader = catalog[row.leader ?? ''];
    const second = catalog[row.second ?? ''];
    const base = catalog[row.base ?? ''];
    return {
      id: row.id,
      name: row.name.trim() || 'Untitled deck',
      owned: row.owner === userId,
      favorite: !!row.favorite,
      folderId: row.folderId,
      leader: [leader?.title, second?.title].filter(Boolean).join(' & ') || 'No leader',
      base: base?.title ?? 'No base',
      format: row.format ?? 'Other',
      artwork: {
        leader: front(catalog, row.leader),
        second: front(catalog, row.second),
        base: front(catalog, row.base),
      },
      aspects: [
        ...new Set([
          ...(leader?.aspects ?? []),
          ...(second?.aspects ?? []),
          ...(base?.aspects ?? []),
        ]),
      ],
    };
  });
}

function foldersFor(userId: string) {
  return db
    .select({ id: deckFolder.id, parentId: deckFolder.parentId, name: deckFolder.name })
    .from(deckFolder)
    .where(eq(deckFolder.userId, userId))
    .orderBy(asc(deckFolder.position), asc(deckFolder.name));
}

export async function listCompanionDecks(userId: string, paged: boolean): Promise<DeckLibrary> {
  const [folders, played, owned, [favorites], formats] = await Promise.all([
    foldersFor(userId),
    db
      .select({
        id: gameResult.deckId,
        recent: sql<boolean>`max(${gameResult.createdAt}) >= (now() at time zone 'UTC') - interval '30 days'`,
      })
      .from(gameResult)
      .where(
        and(
          eq(gameResult.userId, userId),
          eq(gameResult.gameSource, 'karabast'),
          isNotNull(gameResult.deckId),
          lte(gameResult.createdAt, sql`now() at time zone 'UTC'`),
        ),
      )
      .groupBy(gameResult.deckId)
      .orderBy(desc(max(gameResult.createdAt)), asc(gameResult.deckId))
      .limit(12),
    db
      .select({ folderId: deckFolder.id, n: count() })
      .from(deck)
      .leftJoin(deckFolderDeck, eq(deckFolderDeck.deckId, deck.id))
      .leftJoin(
        deckFolder,
        and(eq(deckFolder.id, deckFolderDeck.folderId), eq(deckFolder.userId, userId)),
      )
      .where(eq(deck.userId, userId))
      .groupBy(deckFolder.id),
    db
      .select({ n: count() })
      .from(userDeckFavorite)
      .innerJoin(deck, eq(deck.id, userDeckFavorite.deckId))
      .where(and(eq(userDeckFavorite.userId, userId), deckReadAccess(userId))),
    db.select({ name: format.name }).from(format).orderBy(asc(format.id)),
  ]);
  const counts: Record<string, number> = { all: 0, unfiled: 0, favorites: favorites.n };
  for (const { folderId, n } of owned) {
    counts.all += n;
    if (!folderId) counts.unfiled += n;
    else
      for (const f of getDeckFolderPath(folders, folderId)) counts[f.id] = (counts[f.id] ?? 0) + n;
  }
  const linked = inArray(
    deck.id,
    played.map(p => p.id!),
  );
  // Older unpacked releases still use /decks without the paging flag.
  const scope = paged
    ? linked
    : or(linked, eq(deck.userId, userId), isNotNull(userDeckFavorite.deckId));
  const decks =
    paged && !played.length ? [] : await choices(userId, and(scope, deckReadAccess(userId))!);
  const readable = new Set(decks.map(d => d.id));
  const history = played.filter(p => readable.has(p.id!));
  return {
    folders,
    counts,
    formats: formats.map(f => f.name ?? 'Other'),
    decks,
    lastPlayedId: history[0]?.id ?? null,
    recentIds: history.filter(p => p.recent).map(p => p.id!),
  };
}

export async function companionSelection(userId: string, id: string) {
  const [choice] = await choices(userId, and(eq(deck.id, id), deckReadAccess(userId))!);
  if (choice) return choice;
  // A saved link can have a different name, leader and base than its parent.
  const snapshot = (await readDecks([id], userId, false)).decks[id];
  if (!snapshot?.reference.versionId) return null;
  const [parent] = await choices(
    userId,
    and(eq(deck.id, snapshot.reference.deckId), deckReadAccess(userId))!,
  );
  if (!parent || snapshot.reference.kind === 'open') return parent ?? null;
  const catalog = await getMergedCardList();
  const { leaderCardId1, leaderCardId2, baseCardId, name } = snapshot.deck;
  const leader = catalog[leaderCardId1 ?? ''],
    second = catalog[leaderCardId2 ?? ''],
    base = catalog[baseCardId ?? ''];
  return {
    ...parent,
    versionId: id,
    versionNumber: snapshot.reference.number!,
    name: name.trim() || 'Untitled deck',
    leader: [leader?.title, second?.title].filter(Boolean).join(' & ') || 'No leader',
    base: base?.title ?? 'No base',
    artwork: {
      leader: front(catalog, leaderCardId1),
      second: front(catalog, leaderCardId2),
      base: front(catalog, baseCardId),
    },
    aspects: [
      ...new Set([
        ...(leader?.aspects ?? []),
        ...(second?.aspects ?? []),
        ...(base?.aspects ?? []),
      ]),
    ],
  };
}

export function companionVersions(userId: string, id: string) {
  return db
    .select({ id: deckVersion.id, number: deckVersion.number })
    .from(deckVersion)
    .innerJoin(deck, eq(deckVersion.deckId, deck.id))
    .where(and(eq(deck.id, id), deckReadAccess(userId), isNotNull(deckVersion.savedAt)))
    .orderBy(desc(deckVersion.number));
}

// Resolve title/aspect terms against the merged catalog before applying the SQL limit.
async function searchConditions(search: string) {
  if (!search) return [];
  const cards = Object.entries(await getMergedCardList()).flatMap(([id, card]) =>
    card && (card.type === 'Leader' || card.type === 'Base')
      ? [{ id, text: [card.title, ...card.aspects].join(' ').toLowerCase() }]
      : [],
  );
  return [...new Set(search.toLowerCase().split(/\s+/))].map(term => {
    const ids = cards.filter(c => c.text.includes(term)).map(c => c.id);
    return or(
      sql`strpos(lower(coalesce(nullif(trim(${deck.name}), ''), 'Untitled deck')), ${term}) > 0`,
      inArray(deck.leaderCardId1, ids),
      inArray(deck.leaderCardId2, ids),
      inArray(deck.baseCardId, ids),
    );
  });
}

export async function pageCompanionDecks(userId: string, query: DeckQuery): Promise<DeckPage> {
  let scope: SQL = eq(deck.userId, userId);
  if (query.folder === 'favorites')
    scope = and(isNotNull(userDeckFavorite.deckId), deckReadAccess(userId))!;
  else if (query.folder === 'unfiled') scope = and(scope, isNull(deckFolder.id))!;
  else if (query.folder !== 'all') {
    const folders = await foldersFor(userId);
    if (!folders.some(f => f.id === query.folder)) return { decks: [], nextOffset: null };
    scope = and(
      scope,
      inArray(deckFolder.id, [...getDeckFolderDescendants(folders, query.folder)]),
    )!;
  }
  const rows = await choices(
    userId,
    and(
      scope,
      query.format ? eq(format.name, query.format) : undefined,
      ...(await searchConditions(query.search)),
    )!,
    query,
  );
  return {
    decks: rows.slice(0, deckPageSize),
    nextOffset: rows.length > deckPageSize ? query.offset + deckPageSize : null,
  };
}

async function currentPremierMeta() {
  const [current] = await db
    .select({ id: meta.id, name: meta.name, format: meta.format })
    .from(meta)
    .innerJoin(format, eq(format.id, meta.format))
    .where(and(eq(format.name, 'Premier'), lte(meta.date, new Date().toISOString().slice(0, 10))))
    .orderBy(desc(meta.date), desc(meta.id))
    .limit(1);
  return current;
}
const cut = sql<number>`case ${tournament.bracketInfo} when 'top4' then 4 when 'top8' then 8 when 'top16' then 16 else 0 end`;
// A single event on demand. Do not send Swiss rounds, private deck IDs or points.
export async function companionBracket(id: string): Promise<CutBracket | null> {
  const current = await currentPremierMeta();
  if (!current) return null;
  const [event] = await db
    .select({ size: cut })
    .from(tournament)
    .where(
      and(
        eq(tournament.id, id),
        eq(tournament.imported, true),
        eq(tournament.meta, current.id),
        eq(tournament.format, current.format),
      ),
    );
  if (!event?.size) return null;

  // Check round sizes before the limit, so an incomplete import cannot
  // turn a truncated Swiss round into an elimination round.
  const matches = await db
    .select({
      round: match.round,
      roundSize: sql<number>`count(*) filter (where not ${match.isBye}) over (partition by ${match.round})::int`,
      isBye: match.isBye,
      p1Username: match.p1Username,
      p2Username: match.p2Username,
      gameWin: match.gameWin,
      gameLose: match.gameLose,
      gameDraw: match.gameDraw,
      result: match.result,
    })
    .from(match)
    .where(eq(match.tournamentId, id))
    .orderBy(desc(match.round), asc(match.id))
    .limit(event.size);
  const rounds = orderedBracketRounds(matches, event.size);
  // If the latest round still has multiple matches, no final was recorded.
  if (rounds.at(-1)?.[0]?.roundSize !== 1) return [];
  return rounds.map((round, i) => {
    if (round[0]?.roundSize > event.size / 2 ** (i + 1)) return [];
    return round.map(m => ({
      p1Username: m.p1Username,
      p2Username: m.p2Username,
      gameWin: m.gameWin,
      gameLose: m.gameLose,
      gameDraw: m.gameDraw,
      winnerUsername: bracketWinner(m),
    }));
  });
}

// Load the public cut summaries only when the player opens Tournaments.
export async function listCompanionTournaments(userId: string): Promise<TournamentLibrary> {
  const current = await currentPremierMeta();
  if (!current) return { meta: '', events: [], decks: [] };
  const rows = await db
    .select({
      id: tournament.id,
      name: tournament.name,
      date: tournament.date,
      location: tournament.location,
      attendance: tournament.attendance,
      size: cut,
      deckId: tournamentDeck.deckId,
      placement: tournamentDeck.placement,
      player: tournamentDeck.meleePlayerUsername,
      wins: tournamentDeck.recordWin,
      losses: tournamentDeck.recordLose,
      draws: tournamentDeck.recordDraw,
    })
    .from(tournament)
    .innerJoin(tournamentDeck, eq(tournamentDeck.tournamentId, tournament.id))
    .where(
      and(
        eq(tournament.meta, current.id),
        eq(tournament.format, current.format),
        eq(tournament.imported, true),
        gt(tournamentDeck.placement, 0),
        lte(tournamentDeck.placement, cut),
      ),
    )
    .orderBy(
      desc(tournament.date),
      desc(tournament.attendance),
      asc(tournament.id),
      asc(tournamentDeck.placement),
      asc(tournamentDeck.deckId),
    );
  const ids = [...new Set(rows.map(r => r.deckId))];
  const decks = await choices(
    userId,
    and(
      inArray(deck.id, ids),
      eq(deck.public, 1),
      isNotNull(deck.leaderCardId1),
      isNotNull(deck.baseCardId),
      // Some imported placements have only a player and record.
      exists(
        db
          .select({ id: deckCard.deckId })
          .from(deckCard)
          .where(
            and(eq(deckCard.deckId, deck.id), eq(deckCard.board, 1), gt(deckCard.quantity, 0)),
          ),
      ),
    )!,
  );
  const available = new Set(decks.map(d => d.id));
  const events = new Map<string, TopCut>();
  for (const row of rows) {
    if (!available.has(row.deckId)) continue;
    const { id, name, date, attendance, size, player, deckId, placement } = row;
    if (!events.has(id))
      events.set(id, {
        id,
        name,
        country: /^[a-z]{2}$/i.test(row.location.trim()) ? row.location.trim().toUpperCase() : null,
        date: date.toISOString().slice(0, 10),
        attendance,
        size,
        entries: [],
      });
    events.get(id)!.entries.push({
      deckId,
      placement: placement!,
      player,
      record: [row.wins, row.losses, row.draws].join('–'),
    });
  }
  return { meta: current.name, events: [...events.values()], decks };
}

export async function exportCompanionDeck(userId: string, id: string) {
  // Recheck access at confirmation even if the deck was previously public or shared.
  const { decks, cards } = await readDecks([id], userId);
  const choice = decks[id];
  if (!choice) return null;
  const catalog = await getMergedCardList();
  const exported = createDeckJsonExport(choice.deck, cards[id], choice.user, catalog);
  const list = cards[id]
    .filter(card => card.board === 1 || card.board === 2)
    .map(card => ({
      board: card.board,
      name: catalog[card.cardId]?.name ?? card.cardId,
      count: card.quantity,
      image: front(catalog, card.cardId),
    }));
  const deckVersionId =
    choice.reference.kind === 'saved'
      ? id
      : choice.deck.cardPoolId
        ? null
        : await db.transaction(tx =>
            versionForList(tx, choice.reference.deckId, {
              metadata: versionMetadata(choice.deck),
              cards: versionCards(cards[id]),
            }),
          );
  return {
    list,
    linkable: choice.deck.public === 1 || choice.deck.public === 2,
    deckId: choice.reference.deckId,
    deckVersionId,
    data: {
      ...exported,
      metadata: { name: exported.metadata.name || 'SWUBASE deck' },
      deckID: id,
      deckSource: 'SWUBase',
    },
  };
}
