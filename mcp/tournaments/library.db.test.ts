import { expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { deck } from '../../server/db/schema/deck.ts';
import { deckCard } from '../../server/db/schema/deck_card.ts';
import { tournament } from '../../server/db/schema/tournament.ts';
import { tournamentDeck } from '../../server/db/schema/tournament_deck.ts';
import { tournamentMatch } from '../../server/db/schema/tournament_match.ts';
import { context, dbEnabled, fixture } from '../testing/fixture.ts';
import { createWorkspaceTools } from '../workspace.ts';
import { createTournamentTools } from './tools.ts';
import { searchInput } from './search.ts';
import { toolSuccess } from '../tools/results.ts';

test.skipIf(!dbEnabled)(
  'restricted final events, public coverage, corrected child rows, withdrawal and matchup denominators',
  () =>
    fixture(async (tx, limit, reset) => {
      const ctx = context('swubase');
      const id = crypto.randomUUID(),
        tournamentIds = [id];
      const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
      await tx.insert(tournament).values({
        id,
        userId: 'swubase',
        name: 'PQ - Montréal',
        date: new Date('2026-03-05'),
        format: 1,
        type: 'local',
        location: 'CA',
        continent: 'North America',
        attendance: 5,
        days: 1,
        imported: true,
        bracketInfo: 'none',
      });
      await tx.insert(deck).values(
        ids.map((id, i) => ({
          id,
          userId: 'swubase',
          format: 1,
          public: [1, 1, 1, 0, 2][i],
          leaderCardId1: ['lando', 'vader', 'lando', 'secret', 'secret'][i],
          baseCardId: 'theed-palace',
        })),
      );
      await tx.insert(tournamentDeck).values(
        ids.map((deckId, i) => ({
          tournamentId: id,
          deckId,
          placement: i + 1,
          meleePlayerUsername: 'Player ' + i,
          topRelativeToPlayerCount: false,
          points: 3,
          recordWin: 1,
          recordLose: 1,
          recordDraw: 0,
        })),
      );
      await tx.insert(deckCard).values([
        ...ids
          .filter((_, i) => i !== 2)
          .map((deckId, i) => ({
            deckId,
            board: 1,
            cardId: i > 1 ? 'secret' : 'unit',
            quantity: 2,
            note: 'secret',
          })),
        { deckId: ids[0], board: 2, cardId: 'unit', quantity: 1 },
      ]);
      const match = (round: number, a: number, b: number, result: number) => ({
        tournamentId: id,
        round,
        p1Username: 'one',
        p2Username: b === -1 ? null : 'two',
        p1DeckId: ids[a],
        p2DeckId: ids[b] ?? null,
        p1Points: 3,
        p2Points: 0,
        gameWin: result === 3 ? 2 : 1,
        gameLose: result === 0 ? 2 : 1,
        gameDraw: 0,
        result,
        isBye: b === -1,
      });
      await tx
        .insert(tournamentMatch)
        .values([
          match(1, 0, 1, 3),
          match(1, 1, 0, 0),
          match(2, 1, 0, 3),
          match(3, 0, 1, 1),
          match(4, 0, 2, 3),
          match(5, 1, -1, 3),
          match(6, 0, 3, 3),
        ]);
      await limit();
      const [search, results, meta, matchups, popularity] = createTournamentTools(tx);
      const filters = {
        tournamentIds,
        leaderCardId: 'lando',
        maxPlacement: 1,
        event: 'montreal',
        country: 'ca',
        cards: [{ cardId: 'unit', copies: 3 }],
      };
      const found = await search.execute(searchInput.parse(filters), ctx);
      expect(found.decks.map(d => d.deckId)).toEqual([ids[0]]);
      expect(
        (
          await search.execute(
            searchInput.parse({
              ...filters,
              cards: [{ cardId: 'unit', board: 'sideboard', exclude: true }],
            }),
            ctx,
          )
        ).decks,
      ).toHaveLength(0);
      const response = await results.execute(results.inputSchema.parse({ tournamentId: id }), ctx);
      expect(response.coverage).toMatchObject({ standings: 5, publishedLists: 2, matches: 7 });
      expect(
        (await meta.execute(meta.inputSchema.parse({ tournamentIds, top: 2 }), ctx)).groups,
      ).toContainEqual(
        expect.objectContaining({ key: 'lando', entries: 2, top: 1, conversion: 0.5 }),
      );
      const r = await matchups.execute(
        matchups.inputSchema.parse({
          tournamentIds,
          side: { leaderCardId: 'lando' },
          includeMirrors: false,
        }),
        ctx,
      );
      expect(r.matches).toMatchObject({ wins: 1, losses: 1, draws: 1, denominator: 3 });
      expect(r.games).toMatchObject({ wins: 4, losses: 4 });
      expect(r.excluded).toMatchObject({ duplicates: 1, mirrors: 1, byes: 1, unknown: 1 });
      expect(
        (await popularity.execute(popularity.inputSchema.parse({ tournamentIds }), ctx)).cards[0],
      ).toMatchObject({ copies: 5, mainLists: 2, sideLists: 1, lists: 2, inclusion: 1 });
      const [, manifest, page] = createWorkspaceTools(tx, 'https://mcp.example/mcp');
      const selection = { dataset: 'tournament' as const, tournamentId: id };
      const selections = [{ selection, knownVersion: response.version }];
      expect((await manifest.execute({ selections }, ctx)).entries).toMatchObject([
        { status: 'unchanged' },
      ]);
      const before = await page.execute({ selection, limit: 100, version: response.version }, ctx);
      toolSuccess(before);
      for (const secret of ['secret', ids[3], ids[4]])
        expect(JSON.stringify(before)).not.toContain(secret);
      await reset();
      await tx.update(deckCard).set({ quantity: 1 }).where(eq(deckCard.deckId, ids[0]));
      await limit();
      expect((await manifest.execute({ selections }, ctx)).entries).toMatchObject([
        { status: 'changed' },
      ]);
      await expect(
        page.execute({ selection, limit: 25, version: response.version }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      await reset();
      await tx.update(deck).set({ public: 2 }).where(eq(deck.id, ids[0]));
      await limit();
      expect(
        (await search.execute(searchInput.parse({ tournamentIds }), ctx)).decks.map(d => d.deckId),
      ).toEqual([ids[1]]);
      expect(
        JSON.stringify(
          await results.execute(
            results.inputSchema.parse({ tournamentId: id, section: 'matches' }),
            ctx,
          ),
        ),
      ).not.toContain(ids[0]);
      await reset();
      await tx.update(tournament).set({ imported: false }).where(eq(tournament.id, id));
      await limit();
      expect((await manifest.execute({ selections }, ctx)).entries).toMatchObject([
        { status: 'removed' },
      ]);
    }),
  15000,
);
