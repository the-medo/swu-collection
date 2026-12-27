import { matchDeckIndex, linkDeckMatches, roundMatchPoints } from './constructedMatches.ts';
import { db } from '../../db';
import { tournament } from '../../db/schema/tournament.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  fetchDecklistView,
  fetchDeckMatchesWithMeleeDeckIds,
  fetchMatchesFromRound,
  fetchPlayerDetails,
  fetchRoundStandings,
  fetchTournamentView,
  findDecklistForFormat,
  type ParseStandingsAdditionalInfo,
  parseStandingsToTournamentDeck,
  toNormalizedDecklistInfo,
  type TIUserDecklistMap,
} from './tournamentImportLib.ts';
import { tournamentDeck } from '../../db/schema/tournament_deck.ts';
import { tournamentMatch, type TournamentMatchInsert } from '../../db/schema/tournament_match.ts';
import { deckCard as deckCardTable } from '../../db/schema/deck_card.ts';
import { entityResource, type EntityResourceInsert } from '../../db/schema/entity_resource.ts';
import { deck as deckTable } from '../../db/schema/deck.ts';
import { parseTextToSwubase } from '../decks/deckConverterService.tsx';
import { cardList } from '../../db/lists.ts';
import { updateDeckInformation } from '../decks/updateDeckInformation.ts';
import { batchArray } from '../utils/batch.ts';
import { isLimitedFormat } from '../../../types/Format.ts';
import { importLimitedTournamentMatches } from './limitedTournamentImport.ts';
import { detectMeleeBracketInfo } from './tournamentBracket.ts';
import { TournamentImportNotReadyError } from './tournamentImportNotReady.ts';
import { captureAppearances, captureEnabled } from '../melee/appearances.ts';
import { detailsIdentity, type AccountEvidence } from '../melee/identity.ts';
import { meleeAppearance, meleeAppearanceDeck } from '../../db/schema/melee_identity.ts';

export async function runTournamentImport(
  tournamentId: string,
  forcedRoundId: string | undefined = '',
  rounds: number[] | undefined = undefined,
  options: { requireCompletedRounds?: boolean } = {},
) {
  // let hoverForDecklists = decklistsOnHoverOnly;
  const t = (await db.select().from(tournament).where(eq(tournament.id, tournamentId)))[0];

  const meleeTournamentId = t.meleeId;
  console.log('Melee tournament id: ', meleeTournamentId);
  if (!meleeTournamentId) throw new Error('Melee tournament ID is empty');

  const requiredDecklistFormat = t.format === 1 ? 'Premier' : undefined;

  const selectedRoundNumbers = [...new Set(rounds ?? [])].sort((a, b) => a - b);
  const selectedRounds = new Set(selectedRoundNumbers);
  const isPartialRoundImport = selectedRounds.size > 0;
  let roundId: number | undefined;

  const tournamentView = await fetchTournamentView(meleeTournamentId);
  if (
    options.requireCompletedRounds &&
    (!tournamentView?.rounds.length || tournamentView.rounds.some(round => !round.completed))
  ) {
    throw new TournamentImportNotReadyError('Melee tournament rounds are not complete yet.');
  }
  if (isLimitedFormat(t.format)) {
    await importLimitedTournamentMatches(t, tournamentView?.rounds ?? [], {
      forcedRoundId,
      rounds: selectedRoundNumbers,
    });
    return;
  }
  if (forcedRoundId && forcedRoundId !== '') {
    roundId = parseInt(forcedRoundId);
    console.log('Forced round id: ', roundId);
  } else {
    roundId = tournamentView?.finalRoundId ?? undefined;
    console.log('Round id: ', roundId);
  }
  const allRoundIds = tournamentView?.allRoundIds ?? [];
  const roundIdsToFetch = isPartialRoundImport
    ? (tournamentView?.rounds ?? [])
        .filter(round => selectedRounds.has(round.number))
        .map(round => round.id)
    : allRoundIds;
  console.log('All Round IDs: ', allRoundIds);
  if (isPartialRoundImport) {
    console.log('Selected round numbers: ', selectedRoundNumbers);
  }

  if (!roundId) throw new Error('Round ID is empty');

  let roundStandings = await fetchRoundStandings(roundId);
  if (roundStandings.length === 0) {
    const tournamentRounds = tournamentView?.rounds ?? [];
    const selectedRoundIndex = tournamentRounds.findIndex(round => round.id === roundId);
    const fallbackRounds =
      selectedRoundIndex >= 0
        ? tournamentRounds.slice(0, selectedRoundIndex).reverse()
        : [...tournamentRounds].reverse();

    for (const fallbackRound of fallbackRounds) {
      const fallbackStandings = await fetchRoundStandings(fallbackRound.id);
      if (fallbackStandings.length === 0) continue;

      console.warn(
        `No standings found for round ${roundId}; using ${fallbackRound.name} (${fallbackRound.id}) instead.`,
      );
      roundId = fallbackRound.id;
      roundStandings = fallbackStandings;
      break;
    }
  }

  if (roundStandings.length === 0) {
    throw new TournamentImportNotReadyError(
      `No standings found for tournament ${meleeTournamentId}`,
    );
  }

  console.log('Standing count: ', roundStandings.length);
  let userDecklistMap: TIUserDecklistMap = {};
  let decklistFound = false;
  const authors = new Map<string, AccountEvidence[]>();
  const details = new Map<number, AccountEvidence>();
  const observeAuthor = captureEnabled()
    ? (guid: string, author: AccountEvidence) => {
        authors.set(guid, [...(authors.get(guid) ?? []), author]);
      }
    : undefined;

  for (const standing of roundStandings) {
    const entrantId = standing.Team.Players[0].ID;
    if (!entrantId) continue;

    const decklist = toNormalizedDecklistInfo(
      await findDecklistForFormat(standing.Decklists, requiredDecklistFormat, {
        observeAuthor,
        tournamentId: meleeTournamentId,
        standingFormat: standing.FormatName,
      }),
    );
    if (decklist?.DecklistId) {
      userDecklistMap[entrantId] = decklist;
      decklistFound = true;
    }
  }

  if (!decklistFound) {
    console.log('No matching decklists found in standings, will try decklists on hover');
  }

  let checkedHoverDecklists = 0;
  for (const standing of roundStandings) {
    const entrantId = standing.Team.Players[0].ID;
    if (!entrantId || userDecklistMap[entrantId]) continue;

    checkedHoverDecklists++;
    if (checkedHoverDecklists > 8 && !decklistFound) {
      console.log('No matching decklist found after 8 standings, skipping decklist search');
      break;
    }

    const playerData = await fetchPlayerDetails(entrantId);
    const identity = detailsIdentity(playerData);
    if (identity) details.set(entrantId, identity);
    const decklist = toNormalizedDecklistInfo(
      await findDecklistForFormat(playerData?.decklists, requiredDecklistFormat, {
        observeAuthor,
        tournamentId: meleeTournamentId,
        standingFormat: standing.FormatName,
      }),
    );
    if (decklist?.DecklistId) {
      userDecklistMap[entrantId] = decklist;
      decklistFound = true;
      console.log('Selected decklist: ', decklist);
    }
  }

  if (!decklistFound) {
    throw new TournamentImportNotReadyError('No usable decklists are available from Melee yet.');
  }

  let tournamentDecks = await db
    .select()
    .from(tournamentDeck)
    .where(eq(tournamentDeck.tournamentId, t.id));

  let additionalInfo: ParseStandingsAdditionalInfo = {
    skippedStandings: [],
  };
  if (captureEnabled() && tournamentDecks.length) {
    const linked = await db
      .select({ deckId: meleeAppearanceDeck.deckId, entrantId: meleeAppearance.entrantId })
      .from(meleeAppearanceDeck)
      .innerJoin(meleeAppearance, eq(meleeAppearance.id, meleeAppearanceDeck.appearanceId))
      .where(
        and(
          eq(meleeAppearance.tournamentId, t.id),
          eq(meleeAppearance.meleeTournamentId, meleeTournamentId),
        ),
      );
    additionalInfo.entrantByDeck = new Map(
      linked.flatMap(row => (row.entrantId ? [[row.deckId, row.entrantId] as const] : [])),
    );
  }

  const parsedStandings = roundStandings
    .map(s =>
      parseStandingsToTournamentDeck(s, t, tournamentDecks, additionalInfo, userDecklistMap),
    )
    .filter(x => !!x);

  // Fetch and parse every deck we will replace before creating/deleting any rows.
  // The event can reopen or hide its lists between the live check and this import.
  const preparedDecklists = new Map<string, ReturnType<typeof parseTextToSwubase>>();
  // In a full import, individual players can leave a list empty or unpublished;
  // those decks are imported without cards (existing cards are kept) rather than
  // blocking the event.
  const unavailableDecklists = new Set<string>();
  for (const d of parsedStandings) {
    const guid = d.tournamentDeck.meleeDecklistGuid;
    if (!guid || (isPartialRoundImport && d.exists && !d.filledPlaceholder)) continue;
    if (preparedDecklists.has(guid) || unavailableDecklists.has(guid)) continue;

    const text = await fetchDecklistView(guid, { tournamentId: meleeTournamentId, observeAuthor });
    const cards = parseTextToSwubase(text, cardList, '');
    if (
      !cards.leader1 ||
      !cards.base ||
      !cards.deckCards.some(card => card.board === 1 && card.quantity > 0)
    ) {
      // Partial imports never revisit decks they create, so they must not
      // persist a GUID without its cards.
      if (isPartialRoundImport) {
        throw new TournamentImportNotReadyError(
          `Melee decklist ${guid} is not available or is empty.`,
        );
      }
      console.warn(`Melee decklist ${guid} is not available or is empty.`);
      unavailableDecklists.add(guid);
      continue;
    }
    preparedDecklists.set(guid, cards);
  }
  if (!isPartialRoundImport && preparedDecklists.size === 0) {
    throw new TournamentImportNotReadyError('No usable decklists are available for the standings.');
  }
  // Melee hides lists as a whole while an event is not finalized; only a few
  // unusable lists among mostly usable ones are treated as player-specific.
  if (
    unavailableDecklists.size > 0 &&
    unavailableDecklists.size * 2 >= preparedDecklists.size + unavailableDecklists.size
  ) {
    throw new TournamentImportNotReadyError(
      `${unavailableDecklists.size} of ${preparedDecklists.size + unavailableDecklists.size} Melee decklists are not available or are empty (e.g. ${[...unavailableDecklists][0]}).`,
    );
  }
  if (unavailableDecklists.size > 0) {
    console.warn(
      `Importing without cards for unavailable Melee decklists: ${[...unavailableDecklists].join(', ')}`,
    );
  }

  const matchesByDeck = new Map<string, TournamentMatchInsert[]>();
  const deleteExistingDecks = !isPartialRoundImport;

  for (const d of parsedStandings) {
    console.log('D: ', d.tournamentDeck.deckId);
    if (d.exists) {
      if (d.tournamentDeck.deckId === '') {
        console.warn('Deck ID is empty but it is supposed to exist');
        continue;
      }
      const keepExistingCards =
        !!d.tournamentDeck.meleeDecklistGuid &&
        unavailableDecklists.has(d.tournamentDeck.meleeDecklistGuid);
      if ((deleteExistingDecks || d.filledPlaceholder) && !keepExistingCards) {
        await db.delete(deckCardTable).where(eq(deckCardTable.deckId, d.tournamentDeck.deckId));
        await db.delete(entityResource).where(eq(entityResource.entityId, d.tournamentDeck.deckId));
        console.log(
          'Deck existed - deleted deck cards and resources for deck ' + d.tournamentDeck.deckId,
        );
      }
      if (d.filledPlaceholder) {
        await db
          .update(deckTable)
          .set({ name: d.decklistName })
          .where(eq(deckTable.id, d.tournamentDeck.deckId));
      }
    } else {
      console.log('Creating deck - ', d.decklistName);
      const newDeck = await db
        .insert(deckTable)
        .values({
          userId: 'swubase',
          format: t.format,
          name: d.decklistName,
        })
        .returning();

      const newDeckId = newDeck[0].id;
      console.log('Created new deck ' + newDeckId);
      d.tournamentDeck.deckId = newDeckId;
    }

    const resources: EntityResourceInsert[] = [
      {
        entityType: 'deck',
        entityId: d.tournamentDeck.deckId,
        resourceType: 'tournament-link',
        resourceUrl: `${process.env.VITE_BETTER_AUTH_URL}/tournaments/${t.id}`,
        title: 'Tournament',
      },
      {
        entityType: 'deck',
        entityId: d.tournamentDeck.deckId,
        resourceType: 'melee',
        resourceUrl: `https://melee.gg/Tournament/View/${meleeTournamentId}`,
        title: 'Melee tournament',
      },
    ];

    if (d.tournamentDeck.meleeDecklistGuid && d.tournamentDeck.meleeDecklistGuid !== '') {
      resources.push({
        entityType: 'deck',
        entityId: d.tournamentDeck.deckId,
        resourceType: 'melee',
        resourceUrl: `https://melee.gg/Decklist/View/${d.tournamentDeck.meleeDecklistGuid}`,
        title: 'Melee decklist',
      });
    }

    await db.insert(entityResource).values(resources).onConflictDoNothing();

    // Keep an old label available for a retry if the remaining HTTP requests fail.
    // Replace it only in the transaction which saves the historical observation.
    const retainLabel =
      captureEnabled() &&
      d.previousLabel &&
      d.previousLabel !== d.tournamentDeck.meleePlayerUsername;
    await db
      .insert(tournamentDeck)
      .values(d.tournamentDeck)
      .onConflictDoUpdate({
        target: [tournamentDeck.tournamentId, tournamentDeck.deckId],
        set: {
          ...d.tournamentDeck,
          ...(retainLabel ? { meleePlayerUsername: undefined } : {}),
        },
      });

    if (!d.tournamentDeck.meleePlayerUsername || d.tournamentDeck.meleePlayerUsername === '') {
      console.warn('Melee player username is empty');
    } else if (!d.tournamentDeck.meleeDecklistGuid || d.tournamentDeck.meleeDecklistGuid === '') {
      console.warn('Melee decklist GUID is empty');
    } else {
      const shouldWriteCards = !isPartialRoundImport || !d.exists || d.filledPlaceholder;
      const cards = shouldWriteCards
        ? preparedDecklists.get(d.tournamentDeck.meleeDecklistGuid)
        : undefined;
      if (shouldWriteCards && !cards) {
        console.warn(`No usable cards for decklist ${d.tournamentDeck.meleeDecklistGuid}`);
      } else if (cards) {
        console.log(`Updating leader and base to: ${cards.leader1} ${cards.leader2} ${cards.base}`);
        await db
          .update(deckTable)
          .set({
            leaderCardId1: cards.leader1,
            leaderCardId2: cards.leader2,
            baseCardId: cards.base,
          })
          .where(eq(deckTable.id, d.tournamentDeck.deckId));
        await updateDeckInformation(d.tournamentDeck.deckId);

        console.log(`Inserting deck cards: ${cards.deckCards.length} rows`);
        await db
          .insert(deckCardTable)
          .values(cards.deckCards.map(card => ({ ...card, deckId: d.tournamentDeck.deckId })));
      }

      if (!isPartialRoundImport && d.tournamentDeck.meleePlayerUsername) {
        const matches = await fetchDeckMatchesWithMeleeDeckIds(
          d.tournamentDeck.meleeDecklistGuid,
          t.id,
          d.tournamentDeck.meleePlayerUsername,
        );
        matchesByDeck.set(d.tournamentDeck.deckId, matches);
      }
    }
  }

  const index = matchDeckIndex(parsedStandings, tournamentDecks, additionalInfo.entrantByDeck);
  let matches = linkDeckMatches(index, matchesByDeck);
  if (!matches.length) {
    const raw: TournamentMatchInsert[] = [];
    for (const rid of roundIdsToFetch) {
      raw.push(...(await fetchMatchesFromRound(tournamentId, rid, index.roundDeck)));
    }
    matches = roundMatchPoints(raw);
  }
  const batches = batchArray(
    matches.filter(row => !isPartialRoundImport || selectedRounds.has(row.round)),
    3500,
  );
  await db.transaction(async tx => {
    if (captureEnabled()) {
      const entries = parsedStandings.map(
        ({
          entrant,
          tournamentDeck: row,
          discoveredGuid,
          previousLabel,
          exists,
          hasConflictingEntrant,
        }) => {
          // A legacy name-only match can retain an old list for presentation. It
          // cannot establish that today's entrant owns the old deck.
          const legacyMatch =
            exists && !discoveredGuid && !additionalInfo.entrantByDeck?.has(row.deckId);
          const detail = entrant.entrantId && details.get(entrant.entrantId);
          const evidence = discoveredGuid ? (authors.get(discoveredGuid) ?? []) : [];
          return {
            ...entrant,
            hasConflictingEntrant,
            evidence: detail ? [...evidence, detail] : evidence,
            deck: legacyMatch
              ? undefined
              : { id: row.deckId, guid: row.meleeDecklistGuid, previousLabel },
          };
        },
      );
      const capture = await captureAppearances(tx, t, entries);
      for (const { previousLabel, tournamentDeck: row } of parsedStandings) {
        if (
          !previousLabel ||
          previousLabel === row.meleePlayerUsername ||
          !capture?.savedLabels.has(row.deckId)
        )
          continue;
        await tx
          .update(tournamentDeck)
          .set({ meleePlayerUsername: row.meleePlayerUsername })
          .where(
            and(
              eq(tournamentDeck.tournamentId, t.id),
              eq(tournamentDeck.deckId, row.deckId),
              eq(tournamentDeck.meleePlayerUsername, previousLabel),
              sql`${tournamentDeck.meleeDecklistGuid} is not distinct from ${row.meleeDecklistGuid}`,
            ),
          );
      }
    }
    await tx
      .delete(tournamentMatch)
      .where(
        and(
          eq(tournamentMatch.tournamentId, t.id),
          isPartialRoundImport ? inArray(tournamentMatch.round, selectedRoundNumbers) : undefined,
        ),
      );
    for (const batch of batches) {
      await tx.insert(tournamentMatch).values(batch);
    }
  });

  await db
    .update(deckTable)
    .set({
      public: 1,
      updatedAt: sql`NOW()`,
    })
    .from(tournamentDeck)
    .where(and(eq(deckTable.id, tournamentDeck.deckId), eq(tournamentDeck.tournamentId, t.id)));

  const bracketInfo = detectMeleeBracketInfo(tournamentView?.rounds ?? []);
  if (bracketInfo !== undefined && bracketInfo !== t.bracketInfo) {
    await db
      .update(tournament)
      .set({ bracketInfo, updatedAt: sql`NOW()` })
      .where(eq(tournament.id, t.id));
  }
}
