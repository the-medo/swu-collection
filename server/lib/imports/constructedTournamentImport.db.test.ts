import { afterAll, afterEach, expect, spyOn, test } from 'bun:test';
import { S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { deck } from '../../db/schema/deck.ts';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deckInformation } from '../../db/schema/deck_information.ts';
import { entityResource } from '../../db/schema/entity_resource.ts';
import { tournament } from '../../db/schema/tournament.ts';
import { tournamentDeck } from '../../db/schema/tournament_deck.ts';
import { tournamentMatch } from '../../db/schema/tournament_match.ts';
import {
  meleePlayer,
  meleeAppearance,
  meleeAppearanceDeck,
  meleeNameObservation,
} from '../../db/schema/melee_identity.ts';
import { tournamentIdDecksGetRoute } from '../../routes/tournaments/_id/decks/get.ts';
import { Hono } from 'hono';
import { sendTournamentResultsDiscordMessage } from '../discord/tournamentResults.ts';
import { runTournamentImport } from './tournamentImportWorkflow.ts';

const enabled = process.env.SWUBASE_LIMITED_IMPORT_DB_TEST === '1';
const databaseTest = test.skipIf(!enabled);
if (enabled) {
  const target = new URL(process.env.DATABASE_URL!);
  if (target.hostname !== '127.0.0.1' || !target.pathname.startsWith('/swubase_')) {
    throw new Error('Tests require the isolated worktree database');
  }
}

const tournamentIds: string[] = [];
const identityIds = [randomUUID(), randomUUID()];
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
afterAll(async () => {
  if (!tournamentIds.length) return;
  const links = await db
    .select()
    .from(tournamentDeck)
    .where(inArray(tournamentDeck.tournamentId, tournamentIds));
  const deckIds = links.map(row => row.deckId);
  await db.delete(tournamentMatch).where(inArray(tournamentMatch.tournamentId, tournamentIds));
  await db.delete(tournamentDeck).where(inArray(tournamentDeck.tournamentId, tournamentIds));
  await db.delete(tournament).where(inArray(tournament.id, tournamentIds));
  await db.delete(meleePlayer).where(inArray(meleePlayer.meleeUserId, identityIds));
  if (deckIds.length) {
    await db.delete(deckCard).where(inArray(deckCard.deckId, deckIds));
    await db.delete(deckInformation).where(inArray(deckInformation.deckId, deckIds));
    await db.delete(entityResource).where(inArray(entityResource.entityId, deckIds));
    await db.delete(deck).where(inArray(deck.id, deckIds));
  }
});

const deckText = `Leader
1 | Sabine Wren | Galvanized Revolutionary
Base
1 | Energy Conversion Lab
Main Deck
3 | Battlefield Marine
Sideboard
2 | Resupply`;

function mockConstructedMelee(
  format: number,
  useRoundFallback = false,
  hoverDeck?: 'missing' | 'available',
  topFour = false,
  identities = false,
  aliceLabel = 'Alice',
) {
  const requests: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    if (url.includes('/Tournament/View/')) {
      return new Response(
        '<div id="standings-round-selector-container">' +
          [201, 202]
            .map(
              (id, index) =>
                `<button class="round-selector" data-id="${id}" data-name="${topFour ? ['Semifinals', 'Finals'][index] : `Round ${index + 1}`}" data-is-completed="true"></button>`,
            )
            .join('') +
          '</div>',
      );
    }
    if (url.endsWith('/Standing/GetRoundStandings')) {
      // Cut standings can omit a previously imported opponent who still has a pairing.
      const players = topFour ? ['Alice'] : ['Alice', 'Bob'];
      return Response.json({
        recordsTotal: players.length,
        data: players.map((name, index) => ({
          Rank: index + 1,
          Team: { Players: [{ ID: index + 1, DisplayName: name === 'Alice' ? aliceLabel : name }] },
          FormatName: format === 1 ? 'Premier' : 'Eternal',
          Decklists:
            hoverDeck && name === 'Bob'
              ? []
              : [
                  // Premier discovery must still ignore a limited deck listed first.
                  ...(format === 1 ? [{ DecklistId: 'draft', Format: 'Draft' }] : []),
                  {
                    DecklistId: name,
                    DecklistName: 'Sabine',
                    Format: format === 1 ? 'Premier' : 'Eternal',
                  },
                ],
          MatchWins: 1,
          MatchLosses: 1,
          MatchDraws: 0,
          MatchRecord: '1-1-0',
          Points: 3,
        })),
      });
    }
    if (url.endsWith('/Player/GetPlayerDetails?id=2') && hoverDeck) {
      return Response.json({
        ...(identities
          ? {
              username: 'BobHandle',
              profileImageSource: `https://cdn.melee.gg/userphotos/userprofiles/${identityIds[1]}.jpg?v=0`,
            }
          : {}),
        decklists: hoverDeck === 'available' ? [{ id: 'Bob', name: 'Sabine' }] : [],
      });
    }
    if (/\/Decklist\/View\/(Alice|Bob)$/.test(url)) {
      return new Response(
        `<input id="tournament-id-field" value="12345">
         ${identities && url.endsWith('/Alice') ? `<a href="/Profile/Index/AliceHandle"><img class="decklist-profile-image" src="https://cdn.melee.gg/userphotos/userprofiles/${identityIds[0]}.jpg?v=0"></a>` : ''}
         <div class="decklist-details-row"><span class="text-nowrap">${hoverDeck && url.endsWith('/Bob') ? 'Free-form' : 'Premier'}</span></div>
         <pre id="decklist-swu-text">${deckText}</pre>`,
      );
    }
    if (/\/Decklist\/GetTournamentViewData\/(Alice|Bob)$/.test(url)) {
      const opponent = url.endsWith('/Alice') ? 'Bob' : 'Alice';
      return Response.json({
        Json: JSON.stringify({
          Matches: useRoundFallback
            ? []
            : ['Alice won 2-1-0', 'Bob won 2-0-0'].map((Result, index) => ({
                Round: index + 1,
                Opponent: opponent,
                OpponentDecklistGuid: opponent,
                Result,
              })),
        }),
      });
    }
    const roundId = Number(url.match(/\/Match\/GetRoundMatches\/(\d+)$/)?.[1]);
    if ([201, 202].includes(roundId)) {
      return Response.json({
        recordsTotal: 1,
        data: [
          {
            RoundNumber: roundId - 200,
            Competitors: ['Alice', 'Bob'].map((DisplayName, index) => ({
              Team: { Players: [{ ID: index + 1, DisplayName }] },
            })),
            ResultString: roundId === 201 ? 'Alice won 2-1-0' : 'Bob won 2-0-0',
          },
        ],
      });
    }
    throw new Error(`Unexpected external request: ${url}`);
  }) as typeof fetch;
  return requests;
}

async function createReadinessFixture() {
  const id = randomUUID();
  await db.insert(tournament).values({
    id,
    userId: 'swubase',
    name: 'Import readiness fixture',
    type: 'pq',
    location: 'Test',
    continent: 'Europe',
    attendance: 2,
    format: 1,
    days: 1,
    date: new Date('2026-11-22'),
    meleeId: '12345',
  });
  tournamentIds.push(id);
  return id;
}

function mockUnavailableDecklists(mode: 'references' | 'hidden' | 'empty', onlyBob = false) {
  mockConstructedMelee(1);
  const validFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (mode === 'references' && url.includes('/Player/GetPlayerDetails')) {
      return Response.json({ decklists: null });
    }
    if (mode === 'references' && url.includes('/Standing/GetRoundStandings')) {
      const body = await (await validFetch(input, init)).json();
      return Response.json({
        ...body,
        data: body.data.map((row: any) => ({ ...row, Decklists: [] })),
      });
    }
    if (
      url.includes('/Decklist/View/') &&
      mode !== 'references' &&
      (!onlyBob || url.endsWith('/Bob'))
    ) {
      return new Response(
        mode === 'hidden'
          ? 'Decklist is not public'
          : '<pre id="decklist-swu-text">Leader\nBase\nMain Deck\nSideboard</pre>',
      );
    }
    return validFetch(input, init);
  }) as typeof fetch;
}

databaseTest(
  'unavailable constructed lists fail before creating empty tournament decks',
  async () => {
    for (const mode of ['references', 'hidden', 'empty'] as const) {
      const id = await createReadinessFixture();
      mockUnavailableDecklists(mode);
      await expect(runTournamentImport(id)).rejects.toThrow(/decklist/i);
      expect(
        await db.select().from(tournamentDeck).where(eq(tournamentDeck.tournamentId, id)),
      ).toEqual([]);
      expect(
        await db.select().from(tournamentMatch).where(eq(tournamentMatch.tournamentId, id)),
      ).toEqual([]);
      expect((await db.select().from(tournament).where(eq(tournament.id, id)))[0]!.imported).toBe(
        false,
      );
    }
  },
  15000,
);

databaseTest(
  'a full rerun with half of the decklists hidden preserves every existing deck and match',
  async () => {
    const id = await createReadinessFixture();
    mockConstructedMelee(1);
    await runTournamentImport(id);
    const links = await db.select().from(tournamentDeck).where(eq(tournamentDeck.tournamentId, id));
    const deckIds = links.map(row => row.deckId);
    const snapshot = async () => ({
      links: await db
        .select()
        .from(tournamentDeck)
        .where(eq(tournamentDeck.tournamentId, id))
        .orderBy(tournamentDeck.deckId),
      decks: await db.select().from(deck).where(inArray(deck.id, deckIds)).orderBy(deck.id),
      cards: await db
        .select()
        .from(deckCard)
        .where(inArray(deckCard.deckId, deckIds))
        .orderBy(deckCard.deckId, deckCard.board, deckCard.cardId),
      resources: await db
        .select()
        .from(entityResource)
        .where(inArray(entityResource.entityId, deckIds))
        .orderBy(entityResource.id),
      matches: await db
        .select()
        .from(tournamentMatch)
        .where(eq(tournamentMatch.tournamentId, id))
        .orderBy(tournamentMatch.id),
    });
    const before = await snapshot();
    mockUnavailableDecklists('hidden', true);
    await expect(runTournamentImport(id)).rejects.toThrow(/decklist/i);
    expect(await snapshot()).toEqual(before);
  },
  15000,
);

function mockExtraPlayers(extra: { name: string; empty: boolean }[]) {
  mockConstructedMelee(1);
  const validFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/Standing/GetRoundStandings')) {
      const body = await (await validFetch(input, init)).json();
      const rows = extra.map(({ name }, index) => ({
        ...body.data[1],
        Rank: index + 3,
        Team: { Players: [{ ID: index + 3, DisplayName: name }] },
        Decklists: [{ DecklistId: name, DecklistName: 'Decklist', Format: 'Premier' }],
      }));
      return Response.json({
        ...body,
        recordsTotal: body.data.length + rows.length,
        data: [...body.data, ...rows],
      });
    }
    const player = extra.find(p => url.endsWith(`/${p.name}`));
    if (player && url.includes('/Decklist/View/')) {
      return new Response(
        `<pre id="decklist-swu-text">${
          player.empty ? 'Leader\nBase\nMain Deck\nSideboard' : deckText
        }</pre>`,
      );
    }
    if (player && url.includes('/Decklist/GetTournamentViewData/')) {
      return Response.json({ Json: JSON.stringify({ Matches: [] }) });
    }
    return validFetch(input, init);
  }) as typeof fetch;
}

databaseTest(
  'a single empty decklist among usable lists imports the event without its cards',
  async () => {
    const id = await createReadinessFixture();
    mockExtraPlayers([{ name: 'Carol', empty: true }]);

    await runTournamentImport(id);
    const links = await db
      .select()
      .from(tournamentDeck)
      .where(eq(tournamentDeck.tournamentId, id))
      .orderBy(tournamentDeck.placement);
    expect(links.map(row => row.meleeDecklistGuid)).toEqual(['Alice', 'Bob', 'Carol']);
    const cardsFor = (deckId: string) =>
      db.select().from(deckCard).where(eq(deckCard.deckId, deckId));
    expect(await cardsFor(links[0].deckId)).toHaveLength(2);
    expect(await cardsFor(links[1].deckId)).toHaveLength(2);
    expect(await cardsFor(links[2].deckId)).toEqual([]);
    const [carolDeck] = await db.select().from(deck).where(eq(deck.id, links[2].deckId));
    expect(carolDeck).toMatchObject({ leaderCardId1: null, baseCardId: null });
    expect(
      await db.select().from(tournamentMatch).where(eq(tournamentMatch.tournamentId, id)),
    ).toHaveLength(2);

    // A full rerun while the list is still unavailable keeps previously imported cards.
    await db
      .insert(deckCard)
      .values({ deckId: links[2].deckId, cardId: 'battlefield-marine', board: 1, quantity: 3 });
    await runTournamentImport(id);
    expect(await cardsFor(links[2].deckId)).toHaveLength(1);
  },
  15000,
);

databaseTest(
  'half of the decklists unavailable keeps the import pending without writes',
  async () => {
    const id = await createReadinessFixture();
    mockExtraPlayers([
      { name: 'Carol', empty: true },
      { name: 'Dave', empty: true },
    ]);
    await expect(runTournamentImport(id)).rejects.toThrow(/2 of 4 Melee decklists/);
    expect(
      await db.select().from(tournamentDeck).where(eq(tournamentDeck.tournamentId, id)),
    ).toEqual([]);
  },
  15000,
);

databaseTest(
  'a partial-round import still refuses an unavailable decklist for a new deck',
  async () => {
    const id = await createReadinessFixture();
    mockConstructedMelee(1);
    await runTournamentImport(id);
    const before = await db
      .select()
      .from(tournamentDeck)
      .where(eq(tournamentDeck.tournamentId, id))
      .orderBy(tournamentDeck.placement);

    mockExtraPlayers([
      { name: 'Carol', empty: true },
      { name: 'Dave', empty: false },
      { name: 'Erin', empty: false },
    ]);
    await expect(runTournamentImport(id, '', [2])).rejects.toThrow(/Carol is not available/);
    expect(
      await db
        .select()
        .from(tournamentDeck)
        .where(eq(tournamentDeck.tournamentId, id))
        .orderBy(tournamentDeck.placement),
    ).toEqual(before);
  },
  15000,
);

databaseTest(
  'automatic imports refuse missing or unfinished rounds before fetching standings',
  async () => {
    const id = await createReadinessFixture();
    for (const html of [
      '<div id="standings-round-selector-container"></div>',
      '<div id="standings-round-selector-container"><button class="round-selector" data-id="201" data-name="Semifinals" data-is-completed="true"></button><button class="round-selector" data-id="202" data-name="Finals" data-is-completed="false"></button></div>',
    ]) {
      const requests: string[] = [];
      globalThis.fetch = (async input => {
        requests.push(String(input));
        return new Response(html);
      }) as typeof fetch;
      await expect(
        runTournamentImport(id, undefined, undefined, { requireCompletedRounds: true }),
      ).rejects.toThrow('rounds are not complete');
      expect(requests).toEqual(['https://melee.gg/Tournament/View/12345']);
      expect(
        await db.select().from(tournamentDeck).where(eq(tournamentDeck.tournamentId, id)),
      ).toEqual([]);
    }
  },
);

for (const rounds of [undefined, [2]]) {
  databaseTest(
    `${rounds ? 'partial' : 'full'} import fills a Free-form hover placeholder without duplicating participants`,
    async () => {
      const id = randomUUID();
      await db.insert(tournament).values({
        id,
        userId: 'swubase',
        name: 'Mixed decklist import fixture',
        type: 'pq',
        location: 'Test',
        continent: 'Europe',
        attendance: 2,
        format: 1,
        days: 1,
        date: new Date('2026-01-01'),
        meleeId: '12345',
      });
      tournamentIds.push(id);
      const readLinks = () =>
        db
          .select()
          .from(tournamentDeck)
          .where(eq(tournamentDeck.tournamentId, id))
          .orderBy(tournamentDeck.placement);

      mockConstructedMelee(1, false, 'missing');
      await runTournamentImport(id);
      const initial = await readLinks();
      expect(initial).toHaveLength(2);
      expect(initial.map(row => row.meleeDecklistGuid)).toEqual(['Alice', null]);
      const aliceCards = await db
        .select()
        .from(deckCard)
        .where(eq(deckCard.deckId, initial[0].deckId));
      const aliceResources = await db
        .select()
        .from(entityResource)
        .where(eq(entityResource.entityId, initial[0].deckId))
        .orderBy(entityResource.id);

      const requests = mockConstructedMelee(1, false, 'available');
      await runTournamentImport(id, '', rounds);
      const filled = await readLinks();
      expect(filled.map(row => row.deckId)).toEqual(initial.map(row => row.deckId));
      expect(filled.map(row => row.meleeDecklistGuid)).toEqual(['Alice', 'Bob']);
      expect(requests).toContain('https://melee.gg/Player/GetPlayerDetails?id=2');
      expect(
        await db.select().from(deckCard).where(eq(deckCard.deckId, filled[1].deckId)),
      ).toHaveLength(2);
      const [bob] = await db.select().from(deck).where(eq(deck.id, filled[1].deckId));
      expect(bob).toMatchObject({
        leaderCardId1: 'sabine-wren--galvanized-revolutionary',
        baseCardId: 'energy-conversion-lab',
        name: '#2 Mixed decklist import fixture - Bob [Sabine]',
      });
      if (rounds) {
        expect(
          await db.select().from(deckCard).where(eq(deckCard.deckId, initial[0].deckId)),
        ).toEqual(aliceCards);
        expect(
          await db
            .select()
            .from(entityResource)
            .where(eq(entityResource.entityId, initial[0].deckId))
            .orderBy(entityResource.id),
        ).toEqual(aliceResources);
      }

      await runTournamentImport(id, '', rounds);
      expect(await readLinks()).toEqual(filled);
      expect(
        await db.select().from(deckCard).where(eq(deckCard.deckId, filled[1].deckId)),
      ).toHaveLength(2);
      if (!rounds) {
        // A renamed player's GUID must win over an old placeholder with the
        // current display name, including when assigning match deck IDs.
        await db
          .update(tournamentDeck)
          .set({ meleePlayerUsername: 'OldName' })
          .where(eq(tournamentDeck.deckId, filled[1].deckId));
        const [placeholder] = await db
          .insert(deck)
          .values({
            userId: 'swubase',
            format: 1,
            name: 'Stale placeholder',
          })
          .returning();
        await db.insert(tournamentDeck).values({
          ...filled[1],
          deckId: placeholder.id,
          meleeDecklistGuid: null,
        });
        await runTournamentImport(id);
        const matches = await db
          .select()
          .from(tournamentMatch)
          .where(eq(tournamentMatch.tournamentId, id));
        expect(matches).toHaveLength(2);
        expect(
          matches.every(
            match => match.p1DeckId === filled[0].deckId && match.p2DeckId === filled[1].deckId,
          ),
        ).toBe(true);
      }
    },
    30000,
  );
}

for (const format of [1, 6]) {
  databaseTest(
    `constructed format ${format}: full import, existing deck rerun, round fallback and partial import`,
    async () => {
      const id = randomUUID();
      await db.insert(tournament).values({
        id,
        userId: 'swubase',
        name: 'Constructed import regression fixture',
        type: 'pq',
        location: 'Test',
        continent: 'Europe',
        attendance: 2,
        format,
        days: 1,
        date: new Date('2026-01-01'),
        meleeId: '12345',
        imported: true,
      });
      tournamentIds.push(id);
      const readLinks = () =>
        db
          .select()
          .from(tournamentDeck)
          .where(eq(tournamentDeck.tournamentId, id))
          .orderBy(tournamentDeck.placement);
      const readMatches = () =>
        db
          .select()
          .from(tournamentMatch)
          .where(eq(tournamentMatch.tournamentId, id))
          .orderBy(tournamentMatch.round);

      mockConstructedMelee(format);
      await runTournamentImport(id);
      const links = await readLinks();
      expect(links).toHaveLength(2);
      expect(links.map(row => row.meleeDecklistGuid)).toEqual(['Alice', 'Bob']);
      const deckIds = links.map(row => row.deckId);
      const readCards = () =>
        db
          .select()
          .from(deckCard)
          .where(inArray(deckCard.deckId, deckIds))
          .orderBy(deckCard.deckId, deckCard.board);
      const readResources = () =>
        db
          .select()
          .from(entityResource)
          .where(inArray(entityResource.entityId, deckIds))
          .orderBy(entityResource.id);
      const cards = await readCards();
      for (const deckId of deckIds) {
        expect(cards.filter(row => row.deckId === deckId)).toMatchObject([
          { cardId: 'battlefield-marine', board: 1, quantity: 3 },
          { cardId: 'resupply', board: 2, quantity: 2 },
        ]);
      }
      const initialMatches = await readMatches();
      expect(initialMatches).toHaveLength(2);
      expect(initialMatches).toMatchObject([
        { p1DeckId: deckIds[0], p2DeckId: deckIds[1], result: 3, gameWin: 2, gameLose: 1 },
        { p1DeckId: deckIds[0], p2DeckId: deckIds[1], result: 0, gameWin: 0, gameLose: 2 },
      ]);

      await runTournamentImport(id);
      expect(await readLinks()).toEqual(links);
      expect(await readCards()).toEqual(cards);
      expect((await readMatches()).map(({ id: _id, ...row }) => row)).toEqual(
        initialMatches.map(({ id: _id, ...row }) => row),
      );

      const fallbackRequests = mockConstructedMelee(format, true);
      await runTournamentImport(id);
      expect(fallbackRequests.filter(url => url.includes('/Match/GetRoundMatches/'))).toHaveLength(
        2,
      );
      expect(await readMatches()).toMatchObject([
        { p1DeckId: deckIds[0], p2DeckId: deckIds[1], gameWin: 2, gameLose: 1 },
        { p1DeckId: deckIds[0], p2DeckId: deckIds[1], gameWin: 0, gameLose: 2 },
      ]);
      const beforePartial = await readMatches();
      const resources = await readResources();
      expect(resources).toHaveLength(6);
      const beforePartialTournament = (
        await db.select().from(tournament).where(eq(tournament.id, id))
      )[0]!;
      expect(beforePartialTournament.bracketInfo).toBe('top8');
      const partialRequests = mockConstructedMelee(format, false, undefined, true);
      const captureFlag = process.env.MELEE_IDENTITY_CAPTURE;
      try {
        if (format === 1) {
          // Simulate an event imported before the identity migration.
          await db.delete(meleeAppearance).where(eq(meleeAppearance.tournamentId, id));
        } else {
          process.env.MELEE_IDENTITY_CAPTURE = '0';
        }
        await runTournamentImport(id, '', [2]);
      } finally {
        if (captureFlag === undefined) delete process.env.MELEE_IDENTITY_CAPTURE;
        else process.env.MELEE_IDENTITY_CAPTURE = captureFlag;
      }
      const afterPartialTournament = (
        await db.select().from(tournament).where(eq(tournament.id, id))
      )[0]!;
      // Even a finals-only import detects the cut from the complete schedule.
      expect(afterPartialTournament.bracketInfo).toBe('top4');
      expect(afterPartialTournament.updatedAt.getTime()).toBeGreaterThan(
        beforePartialTournament.updatedAt.getTime(),
      );
      expect((await readMatches())[0]).toEqual(beforePartial[0]);
      expect((await readMatches())[1]).toMatchObject({
        p1DeckId: deckIds[0],
        p2DeckId: deckIds[1],
      });
      expect(await readLinks()).toEqual(links);
      expect(await readCards()).toEqual(cards);
      expect(await readResources()).toEqual(resources);
      expect(partialRequests.some(url => url.includes('/Decklist/'))).toBe(false);
      expect(partialRequests.filter(url => url.includes('/Match/GetRoundMatches/'))).toEqual([
        'https://melee.gg/Match/GetRoundMatches/202',
      ]);
      const decks = await db.select().from(deck).where(inArray(deck.id, deckIds));
      expect(decks).toHaveLength(2);
      for (const row of decks) {
        expect(row).toMatchObject({
          userId: 'swubase',
          format,
          public: 1,
          leaderCardId1: 'sabine-wren--galvanized-revolutionary',
          baseCardId: 'energy-conversion-lab',
        });
      }
      expect(
        await db.select().from(deckInformation).where(inArray(deckInformation.deckId, deckIds)),
      ).toHaveLength(2);
      // Normal results remain eligible for Discord. Dry-run must never contact Discord.
      expect(
        await sendTournamentResultsDiscordMessage({
          tournamentId: id,
          dryRun: true,
          config: {
            enabled: true,
            allowTextOnly: true,
            roleId: 'test-role',
            apiBaseUrl: 'https://discord.invalid',
            appBaseUrl: 'http://localhost:5180',
          },
          fetchFn: (async () => {
            throw new Error('Must not send');
          }) as unknown as typeof fetch,
        }),
      ).toMatchObject({ status: 'dry-run', tournamentId: id });
    },
    30000,
  );
}

databaseTest(
  'captures existing deck and hover responses once, without exposing identities in public tournament rows',
  async () => {
    const id = await createReadinessFixture();
    const requests = mockConstructedMelee(1, false, 'missing', false, true);
    await runTournamentImport(id);
    expect(requests.map(url => new URL(url).pathname)).toEqual([
      '/Tournament/View/12345',
      '/Standing/GetRoundStandings',
      '/Player/GetPlayerDetails',
      '/Decklist/View/Alice',
      '/Decklist/GetTournamentViewData/Alice',
    ]);
    const read = () =>
      db
        .select({
          appearance: meleeAppearance,
          guid: meleePlayer.meleeUserId,
          deckId: meleeAppearanceDeck.deckId,
        })
        .from(meleeAppearance)
        .innerJoin(meleePlayer, eq(meleeAppearance.playerId, meleePlayer.id))
        .innerJoin(meleeAppearanceDeck, eq(meleeAppearance.id, meleeAppearanceDeck.appearanceId))
        .where(eq(meleeAppearance.tournamentId, id))
        .orderBy(meleeAppearance.entrantId);
    const initial = await read();
    expect(initial.map(x => x.guid)).toEqual(identityIds);
    expect(initial.map(x => x.appearance.originalLabel)).toEqual(['Alice', 'Bob']);
    const aliceId = initial[0]!.deckId;
    await db
      .update(tournamentDeck)
      .set({ meleePlayerUsername: 'Former label' })
      .where(eq(tournamentDeck.deckId, aliceId));
    const label = async () =>
      (await db.select().from(tournamentDeck).where(eq(tournamentDeck.deckId, aliceId)))[0]!
        .meleePlayerUsername;
    const fetchFixture = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/Match/GetRoundMatches/202'))
        throw new Error('Interrupted pairing request');
      return fetchFixture(input, init);
    }) as typeof fetch;
    await expect(runTournamentImport(id, '', [2])).rejects.toThrow('Interrupted pairing request');
    expect(await label()).toBe('Former label');
    mockConstructedMelee(1, false, 'available', false, true);
    await runTournamentImport(id, '', [2]);
    expect(await label()).toBe('Alice');
    expect(await read()).toEqual(initial);
    const labels = await db
      .select()
      .from(meleeNameObservation)
      .where(
        inArray(
          meleeNameObservation.appearanceId,
          initial.map(r => r.appearance.id),
        ),
      );
    expect(
      labels
        .map(o => o.username)
        .filter(Boolean)
        .sort(),
    ).toEqual(['AliceHandle', 'BobHandle']);
    expect(labels.find(o => o.source === 'previous')?.displayName).toBe('Former label');
    const response = await new Hono().route('/:id', tournamentIdDecksGetRoute).request('/' + id);
    expect(response.status).toBe(200);
    const payload = await response.text();
    for (const hidden of [
      ...identityIds,
      'AliceHandle',
      'BobHandle',
      ...initial.map(r => r.appearance.id),
    ])
      expect(payload).not.toContain(hidden);
    // Two proposed renames while frozen must not overwrite an unrecorded label.
    await db
      .update(meleeAppearance)
      .set({ conflicted: true })
      .where(eq(meleeAppearance.id, initial[0]!.appearance.id));
    for (const proposed of ['Second', 'Third']) {
      mockConstructedMelee(1, false, 'available', false, true, proposed);
      await runTournamentImport(id, '', [2]);
      expect(await label()).toBe('Alice');
    }
    await checkCloneAndClear(
      id,
      initial.map(row => row.appearance.id),
    );
  },
  25000,
);

async function checkCloneAndClear(sourceId: string, appearanceIds: string[]) {
  const { auth } = await import('../../auth/auth.ts');
  const { tournamentIdExportToBlobPostRoute } = await import(
    '../../routes/tournaments/_id/export-to-blob/post.ts'
  );
  const { tournamentIdImportFromBlobPostRoute } = await import(
    '../../routes/tournaments/_id/import-from-blob/post.ts'
  );
  const { tournamentIdClearDataPostRoute } = await import(
    '../../routes/tournaments/_id/clear-data/post.ts'
  );
  const clone = await createReadinessFixture();
  const files = new Map<string, string>();
  const client = S3Client.prototype as unknown as {
    send: (command: { input: { Key: string; Body?: string } }) => Promise<unknown>;
  };
  const storage = spyOn(client, 'send').mockImplementation(async ({ input }) => {
    if (input.Body) files.set(input.Key, input.Body);
    return { Body: { transformToString: async () => files.get(input.Key) } };
  });
  const permission = spyOn(auth.api, 'userHasPermission').mockResolvedValue({
    success: true,
    error: null,
  });
  try {
    const app = new Hono<{ Variables: { user: { id: string } } }>()
      .use('*', async (c, next) => {
        c.set('user', { id: 'swubase' });
        await next();
      })
      .route('/:id/export', tournamentIdExportToBlobPostRoute)
      .route('/:id/import', tournamentIdImportFromBlobPostRoute)
      .route('/:id/clear', tournamentIdClearDataPostRoute);
    expect((await app.request('/' + sourceId + '/export', { method: 'POST' })).status).toBe(200);
    expect(files.size).toBe(5);
    const payload = [...files.values()].join('');
    for (const hidden of [...identityIds, ...appearanceIds, 'AliceHandle', 'BobHandle'])
      expect(payload).not.toContain(hidden);
    const result = await app.request('/' + clone + '/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceTournamentId: sourceId, markAsImported: false }),
    });
    expect(result.status).toBe(200);
    expect(
      await db.select().from(meleeAppearance).where(eq(meleeAppearance.tournamentId, clone)),
    ).toHaveLength(0);
    expect((await app.request('/' + sourceId + '/clear', { method: 'POST' })).status).toBe(200);
    expect(
      await db.select().from(tournamentDeck).where(eq(tournamentDeck.tournamentId, clone)),
    ).toHaveLength(2);
    expect(
      await db.select().from(meleeAppearance).where(eq(meleeAppearance.tournamentId, sourceId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(meleeNameObservation)
        .where(inArray(meleeNameObservation.appearanceId, appearanceIds)),
    ).toHaveLength(0);
  } finally {
    storage.mockRestore();
    permission.mockRestore();
  }
}
