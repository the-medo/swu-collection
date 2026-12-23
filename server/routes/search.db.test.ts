// SEARCH_DB_TEST=1 bun --env-file=.env.worktree test server/routes/search.db.test.ts
import { expect, spyOn, test } from 'bun:test';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { user } from '../db/schema/auth-schema.ts';
import { deck } from '../db/schema/deck.ts';
import { deckCard } from '../db/schema/deck_card.ts';
import { tournament } from '../db/schema/tournament.ts';
import { tournamentDeck } from '../db/schema/tournament_deck.ts';
import { cardPoolCards, cardPools } from '../db/schema/card_pool.ts';
import { cardPoolDeckCards, cardPoolDecks } from '../db/schema/card_pool_deck.ts';
import {
  maxCardFilters,
  type DeckCardFilter,
  type SearchResponse,
} from '../../shared/types/search.ts';
import { searchRoute } from './search.ts';

test('rejects invalid filters before querying', async () => {
  for (const q of [
    '',
    'scope=users',
    'scope=decks&copies=0',
    'scope=players&eventId=no',
    'q=foo&orderBy=no',
    'q=a',
    'scope=decks&q=a',
    'scope=decks&player=a',
    'scope=tournaments&place=a',
    'scope=players&event=a',
    'q=ab&from=2026-03-01&until=2026-02-01',
    'q=ab&include=a&exclude=a',
    'scope=players&p=-1',
    'q=' + 'a'.repeat(101),
  ]) {
    expect((await searchRoute.request('/?' + q)).status).toBe(400);
  }
});

test('rejects malformed, duplicate or contradictory card rules before querying', async () => {
  for (const cards of [
    '{',
    [],
    [{ id: 'a', board: 'maybe' }],
    [{ id: 'a', copies: 0 }],
    [{ id: 'a', copies: 1.5 }],
    [{ id: 'a', copies: 101 }],
    [{ id: 'a', exclude: 'true' }],
    [{ title: 'Luke Skywalker' }],
    [{ id: 'a' }, { id: 'a' }],
    [
      { id: 'a', board: 'main' },
      { id: 'a', exclude: true },
    ],
    [
      { id: 'a', copies: 3 },
      { id: 'a', exclude: true, copies: 2 },
    ],
    Array.from({ length: maxCardFilters + 1 }, (_, i) => ({ id: String(i) })),
  ]) {
    const query = new URLSearchParams({
      scope: 'decks',
      cards: typeof cards === 'string' ? cards : JSON.stringify(cards),
    });
    expect((await searchRoute.request('/?' + query)).status).toBe(400);
  }
  const mixed = new URLSearchParams({ scope: 'decks', include: 'a', cards: '[{"id":"b"}]' });
  expect((await searchRoute.request('/?' + mixed)).status).toBe(400);
});

test('a cancelled card search gives a safe, actionable response', async () => {
  const transaction = spyOn(db, 'transaction').mockRejectedValueOnce(
    new Error('private SQL details', { cause: { code: '57014' } }),
  );
  try {
    const response = await searchRoute.request('/?scope=decks&include=gnk-power-droid');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      message: 'Search took too long. Try fewer cards or narrow the tournament filters.',
    });
  } finally {
    transaction.mockRestore();
  }
});

test.skipIf(process.env.SEARCH_DB_TEST !== '1')(
  'public search keeps profiles, results and playable contents distinct',
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/swubase_'))
      throw Error('Use an isolated worktree database.');
    const key = 'Search' + crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const pool = crypto.randomUUID();
    const [main, hidden, unlisted, empty, limited, side] = Array.from({ length: 6 }, () =>
      crypto.randomUUID(),
    );
    const ids = [main, hidden, unlisted, empty, limited, side];
    const nickname = key + '_%';
    const get = async (filters: Record<string, string>) => {
      const response = await searchRoute.request('/?' + new URLSearchParams(filters));
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      return ((await response.json()) as { data: SearchResponse }).data;
    };
    const decks = async (extra: Record<string, string> = {}) => {
      const result = await get({ scope: 'decks', q: key, ...extra });
      return result.groups[0].items.map(hit => hit.kind === 'decks' && hit.id).sort();
    };
    const filtered = (...cards: DeckCardFilter[]) => decks({ cards: JSON.stringify(cards) });
    try {
      await db.insert(user).values({
        id: key,
        name: 'account-' + key,
        displayName: nickname,
        email: key + '@invalid.local',
        emailVerified: false,
        currency: 'USD',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const tournamentFixture = {
        id: eventId,
        userId: key,
        name: key + ' Cup São Paulo',
        type: 'pq',
        location: 'CZ',
        continent: 'Europe',
        attendance: 100,
        days: 1,
        date: new Date('2026-03-08'),
        format: 1,
        imported: true,
        additionalInfo: { city: 'Prague', venueName: 'Hall ' + key },
      };
      const exactTitle = 'PQ - ' + key + ', CZ';
      await db.insert(tournament).values([
        tournamentFixture,
        {
          ...tournamentFixture,
          id: crypto.randomUUID(),
          name: exactTitle,
          date: new Date('2025-01-01'),
        },
      ]);
      const byTitle = await get({ scope: 'tournaments', q: exactTitle });
      expect(byTitle.groups[0].items.map(hit => hit.name)).toEqual([
        exactTitle,
        tournamentFixture.name,
      ]);
      await db.insert(cardPools).values({ id: pool, userId: key, visibility: 'private' });
      await db.insert(deck).values(
        ids.map((id, i) => ({
          id,
          userId: key,
          format: 1,
          public: id === hidden ? 0 : id === unlisted ? 2 : 1,
          name: key + (i === 0 ? ' São Paulo' : ' ' + i),
          leaderCardId1: 'leader',
          leaderCardId2: 'second',
          baseCardId: 'base',
          cardPoolId: id === limited ? pool : null,
        })),
      );
      await db.insert(tournamentDeck).values(
        [main, hidden, unlisted, empty].map((deckId, i) => ({
          tournamentId: eventId,
          deckId,
          placement: i + 1,
          recordWin: 1,
          recordLose: 0,
          recordDraw: 0,
          points: 3,
          topRelativeToPlayerCount: true,
          meleePlayerUsername: deckId === main ? ` ${nickname} ` : key + i,
        })),
      );
      await db.insert(deckCard).values([
        ...[main, hidden, unlisted].map(deckId => ({
          deckId,
          cardId: 'a',
          board: 1,
          quantity: 2,
        })),
        { deckId: main, cardId: 'a', board: 2, quantity: 1 },
        { deckId: main, cardId: 'b', board: 3, quantity: 3 },
        { deckId: main, cardId: 'b', board: 1, quantity: 0 },
        { deckId: main, cardId: 'c', board: 2, quantity: 2 },
        { deckId: main, cardId: 'luke-skywalker--jedi-knight', board: 1, quantity: 1 },
        { deckId: side, cardId: 'b', board: 2, quantity: 2 },
        { deckId: limited, cardId: 'b', board: 1, quantity: 1 },
      ]);
      await db
        .insert(cardPoolDecks)
        .values({ deckId: limited, userId: key, cardPoolId: pool, visibility: 'public' });
      await db.insert(cardPoolCards).values(
        ['a', 'a', 'b', 'b', 'c'].map((cardId, i) => ({
          cardPoolId: pool,
          cardPoolNumber: i,
          cardId,
        })),
      );
      await db.insert(cardPoolDeckCards).values(
        (['deck', 'deck', 'pool', 'trash', 'deck'] as const).map((location, i) => ({
          deckId: limited,
          location,
          cardPoolNumber: i,
        })),
      );

      expect(await decks()).toEqual([main, limited, side].sort());
      const deckRows = (await get({ scope: 'decks', q: key })).groups[0].items;
      expect(deckRows).toContainEqual(expect.objectContaining({ id: main, eventLocation: 'CZ' }));
      expect(deckRows).toContainEqual(expect.objectContaining({ id: side, eventLocation: null }));
      expect(await decks({ include: 'a', copies: '3' })).toEqual([main]);
      expect(await decks({ include: 'a', board: 'main', copies: '3' })).toEqual([]);
      expect(await decks({ include: 'a', exclude: 'b', copies: '2' })).toEqual(
        [main, limited].sort(),
      );
      expect(await decks({ include: 'b' })).toEqual([side]);
      expect(await decks({ include: 'b', board: 'main' })).toEqual([]);
      expect(await decks({ include: 'b', board: 'side' })).toEqual([side]);
      expect(await filtered({ id: 'a' }, { id: 'c' })).toEqual([main, limited].sort());
      expect(await filtered({ id: 'a' }, { id: 'b' })).toEqual([]);
      expect(
        await filtered(
          { id: 'a', copies: 2, board: 'main' },
          { id: 'c', copies: 2, board: 'side' },
        ),
      ).toEqual([main]);
      expect(
        await filtered(
          { id: 'a', copies: 2 },
          { id: 'c', board: 'main' },
          { id: 'b', exclude: true },
        ),
      ).toEqual([limited]);
      expect(
        await filtered({ id: 'a', board: 'main' }, { id: 'a', exclude: true, board: 'side' }),
      ).toEqual([limited]);
      expect(await filtered({ id: 'a', copies: 2 }, { id: 'a', exclude: true, copies: 3 })).toEqual(
        [limited],
      );
      expect(await filtered({ id: 'a' }, { id: 'c', exclude: true, copies: 2 })).toEqual([limited]);
      expect(await filtered({ id: 'b', exclude: true }, { id: 'c', exclude: true })).toEqual([]);
      expect(
        await filtered(
          { id: 'second' },
          { id: 'base' },
          { id: 'b', exclude: true },
          { id: 'c', exclude: true, board: 'side' },
        ),
      ).toEqual([limited]);
      expect(
        await filtered(
          { id: 'a' },
          { id: 'c' },
          { id: 'b', exclude: true },
          { id: 'luke-skywalker--hero-of-yavin', exclude: true },
        ),
      ).toEqual([main, limited].sort());
      expect(
        await filtered(
          { id: 'a' },
          { id: 'c' },
          { id: 'b', exclude: true },
          { id: 'luke-skywalker--jedi-knight', exclude: true },
        ),
      ).toEqual([limited]);
      expect(
        await decks({
          country: 'CZ',
          event: 'Prague',
          place: 'Hall',
          eventType: 'pq',
          top: '1',
          player: nickname,
          leader: 'second',
          base: 'base',
          from: '2026-03-08',
          until: '2026-03-08',
        }),
      ).toEqual([main]);
      expect(await decks({ country: 'DE' })).toEqual([]);
      expect(await decks({ eventId, attendance: '101' })).toEqual([]);

      const quick = await get({ q: nickname, quick: 'yes' });
      expect(quick.groups.find(g => g.kind === 'profiles')?.items).toEqual([
        { kind: 'profiles', id: key, name: nickname },
      ]);
      expect(quick.groups.find(g => g.kind === 'players')?.items).toEqual([
        { kind: 'players', name: nickname, latest: '2026-03-08', best: 1, events: 1 },
      ]);
      expect(JSON.stringify(quick)).not.toContain('account-' + key);
      const people = await get({ scope: 'players', q: key, eventId, orderBy: 'placement' });
      expect(people.eventName).toBe(key + ' Cup São Paulo');
      expect(people.groups[0].items.map(hit => hit.name)).toEqual([nickname, key + '3']);
      expect(people.groups[1].items).toEqual([]);
      const events = await get({
        scope: 'tournaments',
        q: 'Hall ' + key,
        player: nickname,
        exactPlayer: 'yes',
        orderBy: 'placement',
      });
      expect(events.groups[0].items[0]).toMatchObject({
        id: eventId,
        placement: 1,
        eventType: 'pq',
        location: 'CZ',
        appearance: {
          deckId: main,
          leader: 'leader',
          secondLeader: 'second',
          base: 'base',
          wins: 1,
          losses: 0,
          draws: 0,
        },
      });
      for (const q of ['Sao Paulo', 'PAULO São', 'pq Prague', 'PQ - Prague, CZ', 'Hall Prague']) {
        const result = await get({ scope: 'tournaments', eventId, q });
        expect(result.groups[0].items).toHaveLength(1);
        expect(result.groups[0].items[0]).not.toHaveProperty('appearance');
      }
      for (const q of ['RC Prague', 'Berlin PQ', '%_', 'Prague missing']) {
        expect((await get({ scope: 'tournaments', eventId, q })).groups[0].items).toEqual([]);
      }
      expect(await decks({ q: 'paulo ' + key + ' SAO' })).toEqual([main]);
      expect(await decks({ event: 'PQ Sao Paulo' })).toEqual([main]);
      const history = async (player: string) =>
        (await get({ scope: 'tournaments', eventId, player, exactPlayer: 'yes' })).groups[0].items;
      expect(await history(key + '1')).toEqual([]);
      expect(await history(key + '2')).toEqual([]);
      expect((await history(key + '3'))[0]).toMatchObject({
        placement: 4,
        appearance: { deckId: null, wins: 1 },
      });
      expect(
        (await get({ scope: 'tournaments', eventId, player: key })).groups[0].items[0],
      ).not.toHaveProperty('appearance');
      // Same spelling twice. The best entry's record and deck must stay together.
      await db
        .update(tournamentDeck)
        .set({ meleePlayerUsername: nickname, recordWin: 0, recordLose: 2 })
        .where(eq(tournamentDeck.deckId, empty));
      expect(await history(nickname)).toMatchObject([
        {
          placement: 1,
          appearance: { deckId: main, wins: 1, losses: 0 },
        },
      ]);
      await db
        .update(tournamentDeck)
        .set({ meleePlayerUsername: 'Žižka ' + key })
        .where(eq(tournamentDeck.deckId, empty));
      expect((await get({ scope: 'players', q: key + ' zizka' })).groups[0].items).toHaveLength(1);
      expect(await history('Zizka ' + key)).toEqual([]);
      expect(
        (await get({ scope: 'tournaments', q: key, player: key + '2' })).groups[0].items,
      ).toEqual([]);
      await db
        .update(cardPoolDecks)
        .set({ visibility: 'unlisted' })
        .where(eq(cardPoolDecks.deckId, limited));
      expect(await decks({ include: 'a' })).toEqual([main]);
      expect(await filtered({ id: 'a' }, { id: 'c' })).toEqual([main]);
      await db
        .update(deck)
        .set({ name: 'Other ' + key + ' Sao Paulo', updatedAt: new Date('2030-01-01') })
        .where(eq(deck.id, side));
      const ranked = await get({ scope: 'decks', q: key + ' sao paulo' });
      expect(ranked.groups[0].items.map(hit => hit.name)).toEqual([
        key + ' São Paulo',
        'Other ' + key + ' Sao Paulo',
      ]);
      await db.insert(deck).values(
        Array.from({ length: 20 }, (_, i) => ({
          userId: key,
          name: key + ' Page ' + i,
          format: 1,
          public: 1,
        })),
      );
      const page1 = await get({ scope: 'decks', q: key, orderBy: 'name' });
      const page2 = await get({ scope: 'decks', q: key, orderBy: 'name', p: '2' });
      expect(page1.groups[0].more).toBeTrue();
      expect(page2.groups[0].more).toBeFalse();
      expect(
        new Set([...page1.groups[0].items, ...page2.groups[0].items].map(hit => hit.name)).size,
      ).toBe(22);
    } finally {
      await db.delete(cardPoolDeckCards).where(eq(cardPoolDeckCards.deckId, limited));
      await db.delete(cardPoolCards).where(eq(cardPoolCards.cardPoolId, pool));
      await db.delete(cardPoolDecks).where(eq(cardPoolDecks.deckId, limited));
      await db.delete(deckCard).where(inArray(deckCard.deckId, ids));
      await db.delete(tournamentDeck).where(eq(tournamentDeck.tournamentId, eventId));
      await db.delete(deck).where(eq(deck.userId, key));
      await db.delete(cardPools).where(eq(cardPools.id, pool));
      await db.delete(tournament).where(eq(tournament.userId, key));
      await db.delete(user).where(eq(user.id, key));
    }
  },
);
