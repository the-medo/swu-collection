import { parseHTML } from 'linkedom';
import { readMeleeDecklistText } from './meleeDecklist.ts';
import {
  decklistIdentity,
  readEntrant,
  type Entrant,
  type AccountEvidence,
} from '../melee/identity.ts';
import { delay } from '../../../lib/swu-resources/lib/delay.ts';
import type { TournamentDeck } from '../../db/schema/tournament_deck.ts';
import type { TournamentMatchInsert } from '../../db/schema/tournament_match.ts';
import type { Tournament } from '../../db/schema/tournament.ts';

export type TIBasicDecklistInfo = {
  id?: string;
  name?: string;
};

export type TIMeleeDecklistReference = TIBasicDecklistInfo & {
  PlayerId?: number;
  DecklistId?: string;
  DecklistName?: string;
  Format?: string;
};

export type TINormalizedDecklistInfo = {
  PlayerId?: number;
  DecklistId?: string;
  DecklistName?: string;
};

export type TIPlayerDataWithDecklists = {
  decklists: TIBasicDecklistInfo[];
  username?: string;
  profileImageSource?: string;
};

export type TIUserDecklistMap = Record<number, TINormalizedDecklistInfo | undefined>;

export type TournamentViewRound = {
  number: number;
  id: number;
  name: string;
  started: boolean;
  completed: boolean;
};

export type TIMeleeTournamentDetail = {
  ID?: number;
  Name?: string;
  BrandImageSource?: string;
  StartDate?: string;
  Status?: string;
  OrganizationId?: number;
  OrganizationName?: string;
  Format?: string;
  ParticipatorCount?: number;
  ParticipationCount?: number;
  [key: string]: unknown;
};

const basicHeaders = {
  cookie: process.env.TOURNAMENT_COOKIE ?? '',
  'sec-ch-ua': '"Not;A=Brand";v="99", "Google Chrome";v="139", "Chromium";v="139"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'cross-site',
  'sec-fetch-user': '?1',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
  'x-requested-with': 'XMLHttpRequest',
  origin: process.env.TOURNAMENT_ORIGIN ?? '',
  accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
  'accept-encoding': 'gzip, deflate, br, zstd',
  'accept-language': 'en,sk;q=0.9,cs;q=0.8,pt;q=0.7',
};

const formPostHeaders = {
  ...basicHeaders,
  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
};

export interface TournamentViewResult {
  finalRoundId: number | null;
  allRoundIds: number[];
  rounds: TournamentViewRound[];
}

const parseBooleanAttribute = (value: string | null) => value?.toLowerCase() === 'true';

const parseRoundNumber = (name: string) => {
  const match = name.match(/^Round\s+(\d+)$/i);
  if (!match) return null;

  const roundNumber = Number.parseInt(match[1], 10);
  return Number.isFinite(roundNumber) ? roundNumber : null;
};

const readRoundButtons = (
  document: Document,
  selector: string,
  source: 'standings' | 'pairings',
): TournamentViewRound[] => {
  const rounds: TournamentViewRound[] = [];

  document.querySelectorAll(selector).forEach((button, index) => {
    const id = Number.parseInt(button.getAttribute('data-id') ?? '', 10);
    if (!Number.isFinite(id)) return;

    const name = button.getAttribute('data-name') ?? button.textContent?.trim() ?? '';
    if (!name) return;

    const completed =
      source === 'standings'
        ? parseBooleanAttribute(button.getAttribute('data-is-completed'))
        : false;
    const started =
      source === 'pairings' ? parseBooleanAttribute(button.getAttribute('data-is-started')) : false;

    rounds.push({
      id,
      name,
      number: parseRoundNumber(name) ?? index + 1,
      started: started || completed,
      completed,
    });
  });

  return rounds;
};

const mergeTournamentViewRounds = (
  standingsRounds: TournamentViewRound[],
  pairingsRounds: TournamentViewRound[],
) => {
  const orderSource = standingsRounds.length > 0 ? standingsRounds : pairingsRounds;
  const numberById = new Map(orderSource.map(round => [round.id, round.number]));
  const roundsById = new Map<number, TournamentViewRound>();

  for (const round of [...standingsRounds, ...pairingsRounds]) {
    const number = parseRoundNumber(round.name) ?? numberById.get(round.id) ?? round.number;
    const existing = roundsById.get(round.id);

    if (!existing) {
      roundsById.set(round.id, {
        ...round,
        number,
      });
      continue;
    }

    roundsById.set(round.id, {
      ...existing,
      name: existing.name || round.name,
      number: existing.number || number,
      started: existing.started || round.started || round.completed,
      completed: existing.completed || round.completed,
    });
  }

  return [...roundsById.values()].sort((a, b) => a.number - b.number);
};

export async function fetchTournamentView(
  tournamentId: string | number,
): Promise<TournamentViewResult | undefined> {
  try {
    await delay(500);
    const url = `https://melee.gg/Tournament/View/${tournamentId}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...basicHeaders,
      },
    });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch tournament view: ${response.status} ${response.statusText} ${response}`,
      );
    }

    const html = await response.text();
    const { document } = parseHTML(html);

    const standingsRounds = readRoundButtons(
      document,
      '#standings-round-selector-container button.round-selector',
      'standings',
    );
    const pairingsRounds = readRoundButtons(
      document,
      '#pairings-round-selector-container button.round-selector',
      'pairings',
    );
    const rounds = mergeTournamentViewRounds(standingsRounds, pairingsRounds);

    const allRoundIds = (standingsRounds.length > 0 ? standingsRounds : rounds).map(
      round => round.id,
    );
    const finalRoundId = standingsRounds.at(-1)?.id ?? rounds.at(-1)?.id ?? null;

    if (finalRoundId) {
      console.log('Final Round ID:', finalRoundId);
      console.log('All Round IDs:', allRoundIds);
      return {
        finalRoundId,
        allRoundIds,
        rounds,
      };
    }

    console.log('Final Round Button not found!');
    return undefined;
  } catch (error) {
    console.error('Error fetching tournament view:', error);
    throw error;
  }
}

export async function fetchTournamentDetails(
  tournamentId: string | number,
): Promise<TIMeleeTournamentDetail> {
  try {
    await delay(500);
    const url = `https://melee.gg/Tournament/GetTournamentDetails?id=${tournamentId}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...basicHeaders,
      },
    });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch tournament details: ${response.status} ${response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    console.error('Error fetching tournament details:', error);
    throw error;
  }
}

export async function fetchRoundStandings(roundId: number) {
  let recordsTotal = -1;
  const data = [];
  const url = 'https://melee.gg/Standing/GetRoundStandings';

  try {
    let start = 0;

    while (recordsTotal === -1 || data.length < recordsTotal) {
      await delay(500);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...formPostHeaders,
        },
        body: `draw=4&columns%5B0%5D%5Bdata%5D=Rank&columns%5B0%5D%5Bname%5D=Rank&columns%5B0%5D%5Bsearchable%5D=true&columns%5B0%5D%5Borderable%5D=true&columns%5B0%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B0%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B1%5D%5Bdata%5D=Player&columns%5B1%5D%5Bname%5D=Player&columns%5B1%5D%5Bsearchable%5D=false&columns%5B1%5D%5Borderable%5D=false&columns%5B1%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B1%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B2%5D%5Bdata%5D=Decklists&columns%5B2%5D%5Bname%5D=Decklists&columns%5B2%5D%5Bsearchable%5D=false&columns%5B2%5D%5Borderable%5D=false&columns%5B2%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B2%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B3%5D%5Bdata%5D=MatchRecord&columns%5B3%5D%5Bname%5D=MatchRecord&columns%5B3%5D%5Bsearchable%5D=false&columns%5B3%5D%5Borderable%5D=false&columns%5B3%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B3%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B4%5D%5Bdata%5D=GameRecord&columns%5B4%5D%5Bname%5D=GameRecord&columns%5B4%5D%5Bsearchable%5D=false&columns%5B4%5D%5Borderable%5D=false&columns%5B4%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B4%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B5%5D%5Bdata%5D=Points&columns%5B5%5D%5Bname%5D=Points&columns%5B5%5D%5Bsearchable%5D=true&columns%5B5%5D%5Borderable%5D=true&columns%5B5%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B5%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B6%5D%5Bdata%5D=OpponentMatchWinPercentage&columns%5B6%5D%5Bname%5D=OpponentMatchWinPercentage&columns%5B6%5D%5Bsearchable%5D=false&columns%5B6%5D%5Borderable%5D=true&columns%5B6%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B6%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B7%5D%5Bdata%5D=TeamGameWinPercentage&columns%5B7%5D%5Bname%5D=TeamGameWinPercentage&columns%5B7%5D%5Bsearchable%5D=false&columns%5B7%5D%5Borderable%5D=true&columns%5B7%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B7%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B8%5D%5Bdata%5D=OpponentGameWinPercentage&columns%5B8%5D%5Bname%5D=OpponentGameWinPercentage&columns%5B8%5D%5Bsearchable%5D=false&columns%5B8%5D%5Borderable%5D=true&columns%5B8%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B8%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B9%5D%5Bdata%5D=FinalTiebreaker&columns%5B9%5D%5Bname%5D=FinalTiebreaker&columns%5B9%5D%5Bsearchable%5D=false&columns%5B9%5D%5Borderable%5D=true&columns%5B9%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B9%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B10%5D%5Bdata%5D=OpponentCount&columns%5B10%5D%5Bname%5D=OpponentCount&columns%5B10%5D%5Bsearchable%5D=true&columns%5B10%5D%5Borderable%5D=true&columns%5B10%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B10%5D%5Bsearch%5D%5Bregex%5D=false&order%5B0%5D%5Bcolumn%5D=0&order%5B0%5D%5Bdir%5D=asc&start=${start}&length=500&search%5Bvalue%5D=&search%5Bregex%5D=false&roundId=${roundId}`,
      });

      if (!response.ok) {
        throw new Error(
          `Failed to fetch round standings: ${response.status} ${response.statusText}`,
        );
      }

      // Return the JSON response
      const res = await response.json();
      data.push(...res.data);
      recordsTotal = res.recordsTotal;
      start += 500;
    }

    return data;
  } catch (error) {
    console.error('Error fetching round standings:', error);
    throw error;
  }
}

export async function fetchPlayerDetails(playerId: number): Promise<TIPlayerDataWithDecklists> {
  try {
    await delay(300);
    const url = `https://melee.gg/Player/GetPlayerDetails?id=${playerId}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...basicHeaders,
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch player details: ${response.status} ${response.statusText}`);
    }
    console.log('Fetched player details:', playerId);

    return await response.json();
  } catch (error) {
    console.error('Error fetching tournament view:', error);
    throw error;
  }
}

export async function fetchDeckMatchesWithMeleeDeckIds(
  deckId: string,
  tournamentId: string,
  p1Username: string,
): Promise<TournamentMatchInsert[]> {
  console.log(`Fetching matches for ${p1Username} with deckId ${deckId}`);
  const url = `https://melee.gg/Decklist/GetTournamentViewData/${deckId}`;

  try {
    await delay(500);
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...basicHeaders,
      },
    });

    if (!response.ok) {
      console.warn(`Failed to fetch deck matches: ${response.status} ${response.statusText}`);
      return [];
    }

    // Return the JSON response
    const res = await response.json();

    const matchesData = JSON.parse(res.Json).Matches;

    let points = 0;
    return matchesData.map((match: any) => {
      const pointsBefore = points;
      let isBye = false;
      let result = 0;
      let gameWin = 0,
        gameLose = 0,
        gameDraw = 0;
      if (match.Result.includes(' was assigned a bye')) {
        isBye = true;
      } else if (match.Result.endsWith(' Draw')) {
        gameDraw = 3;
        points += 1;
        result = 1;
      } else if (match.Result.includes(' forfeited the match')) {
        console.log(`Doing nothing - ${match.Result}`);
        //not sure if only one player or both of them - edge case, whatever
      } else {
        const matchResult = match.Result.split(' won ');
        const gameResult = matchResult.pop();
        const userName = matchResult.join(' won '); //just in case someone is named "Dude won the Potato"
        const results = gameResult.split('-');

        if (matchResult.length === 1 && results.length === 3) {
          if (userName === p1Username) {
            gameWin = results[0] ?? 0;
            gameLose = results[1] ?? 0;
            gameDraw = results[2] ?? 0;
            result = 3;
            points += 3;
          } else {
            gameWin = results[1] ?? 0;
            gameLose = results[0] ?? 0;
            gameDraw = results[2] ?? 0;
          }
        } else {
          console.log(
            `Not sure what to do, doing nothing: matchResult.length = ${matchResult.length}; results.length = ${results.length};`,
          );
        }
      }

      return {
        tournamentId,
        round: match.Round,
        p1Username,
        p1DeckId: deckId,
        p1Points: pointsBefore,
        p2Username: isBye ? null : (match.Opponent ?? ''), //There is also OpponentUsername, but we want display name
        p2DeckId: isBye ? null : (match.OpponentDecklistGuid ?? ''),
        p2Points: isBye ? null : pointsBefore, //this can be inaccurate and is updated later
        gameWin,
        gameLose,
        gameDraw,
        result,
        isBye,
      };
    });
  } catch (error) {
    console.error('Error fetching round standings:', error);
    throw error;
  }
}

/**
 * Fetches raw Melee match rows for a round. This is shared by the finished
 * tournament import and the live tournament checker.
 */
export async function fetchRoundMatches(
  roundId: number,
  { requireComplete = false }: { requireComplete?: boolean } = {},
): Promise<any[]> {
  let recordsTotal = -1;
  const matchesData = [];
  const url = `https://melee.gg/Match/GetRoundMatches/${roundId}`;

  try {
    let start = 0;

    while (recordsTotal === -1 || matchesData.length < recordsTotal) {
      await delay(500);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...formPostHeaders,
        },
        body: `draw=7&columns%5B0%5D%5Bdata%5D=TableNumber&columns%5B0%5D%5Bname%5D=TableNumber&columns%5B0%5D%5Bsearchable%5D=true&columns%5B0%5D%5Borderable%5D=true&columns%5B0%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B0%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B1%5D%5Bdata%5D=PodNumber&columns%5B1%5D%5Bname%5D=PodNumber&columns%5B1%5D%5Bsearchable%5D=true&columns%5B1%5D%5Borderable%5D=true&columns%5B1%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B1%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B2%5D%5Bdata%5D=Teams&columns%5B2%5D%5Bname%5D=Teams&columns%5B2%5D%5Bsearchable%5D=false&columns%5B2%5D%5Borderable%5D=false&columns%5B2%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B2%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B3%5D%5Bdata%5D=Decklists&columns%5B3%5D%5Bname%5D=Decklists&columns%5B3%5D%5Bsearchable%5D=false&columns%5B3%5D%5Borderable%5D=false&columns%5B3%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B3%5D%5Bsearch%5D%5Bregex%5D=false&columns%5B4%5D%5Bdata%5D=ResultString&columns%5B4%5D%5Bname%5D=ResultString&columns%5B4%5D%5Bsearchable%5D=false&columns%5B4%5D%5Borderable%5D=false&columns%5B4%5D%5Bsearch%5D%5Bvalue%5D=&columns%5B4%5D%5Bsearch%5D%5Bregex%5D=false&order%5B0%5D%5Bcolumn%5D=0&order%5B0%5D%5Bdir%5D=asc&start=${start}&length=500&search%5Bvalue%5D=&search%5Bregex%5D=false`,
      });

      if (!response.ok) {
        if (requireComplete) {
          throw new Error(
            `Failed to fetch round ${roundId}: ${response.status} ${response.statusText}`,
          );
        }
        console.warn(`Failed to fetch round matches: ${response.status} ${response.statusText}`);
        return [];
      }

      const res = await response.json();
      if (
        requireComplete &&
        (!Array.isArray(res.data) ||
          !Number.isInteger(res.recordsTotal) ||
          res.recordsTotal < 0 ||
          (res.data.length === 0 && matchesData.length < res.recordsTotal))
      ) {
        throw new Error(`Incomplete match response for round ${roundId}`);
      }
      matchesData.push(...res.data);
      recordsTotal = res.recordsTotal;
      start += 500;
    }

    return matchesData;
  } catch (error) {
    console.error('Error fetching round matches:', error);
    throw error;
  }
}

/**
 * Fetches all matches for a specific round in a tournament.
 *
 * This function is an alternative to fetchDeckMatchesWithMeleeDeckIds when decklists
 * are not available. It fetches matches directly from the round endpoint and parses
 * them using the same logic.
 *
 * @param tournamentId - The ID of the tournament
 * @param roundId - The ID of the round to fetch matches from
 * @param resolveDeck - Resolves an event entrant or an unambiguous legacy name.
 */
export async function fetchMatchesFromRound(
  tournamentId: string,
  roundId: number,
  resolveDeck: (id: number | undefined, label: string) => string | null,
): Promise<TournamentMatchInsert[]> {
  console.log(`Fetching matches for round ${roundId} in tournament ${tournamentId}`);

  try {
    const matchesData = await fetchRoundMatches(roundId);
    const matches: TournamentMatchInsert[] = [];

    for (const match of matchesData) {
      // Skip matches without competitors
      if (!match.Competitors || match.Competitors.length === 0) continue;

      // Check if it's a bye
      let isBye = false;
      if (match.Competitors.length === 1 || match.ResultString.includes('was assigned a bye')) {
        isBye = true;
      }

      // Get player 1 info
      const p1 = match.Competitors[0];
      const p1Username = p1.Team.Players[0].DisplayName;

      // Get player 2 info (if not a bye)
      let p2Username = null;
      if (!isBye && match.Competitors.length > 1) {
        p2Username = match.Competitors[1].Team.Players[0].DisplayName;
      }

      // Parse match result
      let result = 0;
      let gameWin = 0,
        gameLose = 0,
        gameDraw = 0;
      let points = 0;
      const pointsBefore = points;

      if (isBye) {
        // Handle bye - player gets a win
        gameWin = p1.GameByes || 2;
        points += 3;
        result = 3;
      } else if (match.ResultString.endsWith(' Draw')) {
        // Handle draw
        gameDraw = match.GameDraws || 3;
        points += 1;
        result = 1;
      } else if (match.ResultString.includes(' forfeited the match')) {
        console.log(`Doing nothing - ${match.ResultString}`);
        // Forfeit handling could be added here if needed
      } else if (match.ResultString.includes(' won ')) {
        // Handle win/loss
        const matchResult = match.ResultString.split(' won ');
        const gameResult = matchResult.pop();
        const userName = matchResult.join(' won '); // Just in case someone is named "Dude won the Potato"

        if (gameResult && gameResult.includes('-')) {
          const results = gameResult.split('-');

          if (matchResult.length === 1 && results.length === 3) {
            if (userName === p1Username) {
              // Player 1 won
              gameWin = parseInt(results[0]) || 0;
              gameLose = parseInt(results[1]) || 0;
              gameDraw = parseInt(results[2]) || 0;
              result = 3;
              points += 3;
            } else if (userName === p2Username) {
              // Player 2 won
              gameWin = parseInt(results[1]) || 0;
              gameLose = parseInt(results[0]) || 0;
              gameDraw = parseInt(results[2]) || 0;
            } else {
              // Handle case where winner doesn't match either player
              console.log(
                `Winner ${userName} doesn't match either player: ${p1Username} or ${p2Username}`,
              );
            }
          } else {
            console.log(
              `Not sure what to do, doing nothing: matchResult.length = ${matchResult.length}; results.length = ${results.length};`,
            );
          }
        }
      }

      const p1DeckId = resolveDeck(p1.Team.Players[0].ID, p1Username);
      const p2DeckId = p2Username
        ? resolveDeck(match.Competitors[1].Team.Players[0].ID, p2Username)
        : null;

      // Create match object
      matches.push({
        tournamentId,
        round: match.RoundNumber,
        p1Username,
        p1DeckId,
        p1Points: pointsBefore,
        p2Username,
        p2DeckId,
        p2Points: isBye ? null : pointsBefore, // This can be inaccurate and is updated later
        gameWin,
        gameLose,
        gameDraw,
        result,
        isBye,
      });
    }

    return matches;
  } catch (error) {
    console.error('Error fetching round matches:', error);
    throw error;
  }
}

async function fetchDecklistPage(decklistId: string): Promise<Document | undefined> {
  const url = `https://melee.gg/Decklist/View/${decklistId}`;

  try {
    await delay(500);
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...basicHeaders,
      },
    });

    if (!response.ok) {
      console.warn(`Failed to fetch deck view: ${response.status} ${response.statusText}`);
      return undefined;
    }

    const html = await response.text();
    const { document } = parseHTML(html);

    return document;
  } catch (error) {
    console.error('Error fetching decklist view:', error);
    throw error;
  }
}

export const toNormalizedDecklistInfo = (
  decklist: TIMeleeDecklistReference | undefined,
): TINormalizedDecklistInfo | undefined => {
  if (!decklist) return undefined;

  return {
    ...(decklist.PlayerId != null ? { PlayerId: decklist.PlayerId } : {}),
    DecklistId: decklist.DecklistId ?? decklist.id,
    DecklistName: decklist.DecklistName ?? decklist.name,
  };
};

const decklistHasFormat = (document: Document, format: string) =>
  Array.from(document.querySelectorAll('.decklist-details-row .text-nowrap')).some(
    element => element.textContent?.trim() === format,
  );

type TIDecklistFormatContext = {
  tournamentId: string | number;
  standingFormat?: string;
  observeAuthor?: (decklistId: string, author: AccountEvidence) => void;
};

export async function findDecklistForFormat<T extends TIMeleeDecklistReference>(
  decklists: T[] | undefined,
  requiredFormat?: string,
  context?: TIDecklistFormatContext,
): Promise<T | undefined> {
  if (!requiredFormat) {
    return decklists?.[0];
  }

  const allowFreeform = requiredFormat === 'Premier' && context?.standingFormat === 'Premier';
  let freeformFallback: T | undefined;

  for (const decklist of decklists ?? []) {
    if (decklist.Format === requiredFormat) {
      return decklist;
    }

    if (decklist.Format !== undefined && !(allowFreeform && decklist.Format === 'Free-form')) {
      continue;
    }

    const decklistId = decklist.DecklistId ?? decklist.id;
    if (!decklistId) continue;

    const document = await fetchDecklistPage(decklistId);
    if (document && context?.observeAuthor) {
      const author = decklistIdentity(document, String(context.tournamentId));
      if (author) context.observeAuthor(decklistId, author);
    }
    if (document && decklistHasFormat(document, requiredFormat)) {
      return decklist;
    }

    // Some Premier events expose submitted decks only on hover and label those
    // pages Free-form. Require the current tournament and a readable SWU export,
    // and keep looking for an exact format match before using this fallback.
    if (
      !freeformFallback &&
      allowFreeform &&
      document &&
      decklistHasFormat(document, 'Free-form') &&
      document.querySelector('input#tournament-id-field')?.getAttribute('value') ===
        String(context?.tournamentId) &&
      readMeleeDecklistText(document).trim()
    ) {
      freeformFallback = decklist;
    }
  }

  return freeformFallback;
}

export const findPremierDecklist = <T extends TIMeleeDecklistReference>(
  decklists: T[] | undefined,
) => findDecklistForFormat(decklists, 'Premier');

export async function fetchDecklistView(decklistId: string, context?: TIDecklistFormatContext) {
  const document = await fetchDecklistPage(decklistId);
  if (!document) return '';

  try {
    if (context?.observeAuthor) {
      const author = decklistIdentity(document, String(context.tournamentId));
      if (author) context.observeAuthor(decklistId, author);
    }
    const decklist = readMeleeDecklistText(document);

    if (!decklist) {
      console.warn(`decklist-swu-text not found in https://melee.gg/Decklist/View/${decklistId}`);
      return '';
    }

    return decklist;
  } catch (error) {
    console.error('Error parsing decklist view:', error);
    throw error;
  }
}

export type ParsedStanding = {
  tournamentDeck: TournamentDeck;
  decklistName: string;
  exists: boolean;
  filledPlaceholder: boolean;
  entrant: Entrant;
  hasConflictingEntrant: boolean;
  discoveredGuid: string | null;
  previousLabel?: string | null;
};
export type ParseStandingsAdditionalInfo = {
  /**
   * sometimes melee has users with 0-0-0 matches very high up in the standings
   * - in that case, we need to skip them and change placements of all players after them
   */
  skippedStandings: ParsedStanding[];
  claimedDeckIds?: Set<string>;
  entrantByDeck?: Map<string, number>;
};

export const parseStandingsToTournamentDeck = (
  standing: any,
  tournament: Tournament,
  availableDecks: TournamentDeck[],
  additionalInfo: ParseStandingsAdditionalInfo,
  userDecklistMap: TIUserDecklistMap | undefined,
): ParsedStanding | undefined => {
  const placement = standing.Rank - additionalInfo.skippedStandings.length;
  const meleePlayerUsername = standing.Team.Players[0].DisplayName;
  const entrant = readEntrant(standing.Team.Players[0]);
  const decklistInfo = userDecklistMap?.[standing.Team.Players[0].ID];

  if (decklistInfo) {
    console.log(`Found selected decklist for ${meleePlayerUsername}`);
  } else {
    console.log(`No selected decklist found for ${meleePlayerUsername}`);
  }

  const discoveredGuid = decklistInfo?.DecklistId ?? null;

  const uniqueCandidate = (candidates: TournamentDeck[]) => {
    if (candidates.length > 1) {
      throw new Error(
        `Ambiguous existing tournament decks for ${meleePlayerUsername}. Resolve duplicate participant names or stale tournament rows before re-importing.`,
      );
    }
    return candidates[0];
  };
  let exists = discoveredGuid
    ? uniqueCandidate(availableDecks.filter(d => d.meleeDecklistGuid === discoveredGuid))
    : undefined;
  // Keep renamed entrants attached to their own placeholder. A different entrant
  // with the same display name cannot claim it on a later pass.
  const known = additionalInfo.entrantByDeck;
  if (!exists && entrant.entrantId && known) {
    const same = availableDecks.filter(
      d => known.get(d.deckId) === entrant.entrantId && (!discoveredGuid || !d.meleeDecklistGuid),
    );
    exists = uniqueCandidate(same);
  }
  if (!exists && meleePlayerUsername) {
    // Fill a player's placeholder when their decklist becomes available. Null
    // GUIDs are not identities: matching them merges unrelated participants.
    const discoveredGuids = new Set(
      Object.values(userDecklistMap ?? {}).map(decklist => decklist?.DecklistId),
    );
    const playerDecks = availableDecks.filter(
      d =>
        !known?.has(d.deckId) &&
        d.meleePlayerUsername === meleePlayerUsername &&
        (!d.meleeDecklistGuid || (!discoveredGuid && !discoveredGuids.has(d.meleeDecklistGuid))),
    );
    const placeholders = playerDecks.filter(d => !d.meleeDecklistGuid);
    exists = uniqueCandidate(placeholders.length ? placeholders : playerDecks);
  }
  const meleeDecklistGuid = discoveredGuid ?? exists?.meleeDecklistGuid ?? null;
  const decklistName = `#${placement} ${tournament.name} - ${meleePlayerUsername} [${decklistInfo?.DecklistName}]`;

  const result = {
    tournamentDeck: {
      tournamentId: tournament.id,
      deckId: exists ? exists.deckId : '',
      placement,
      topRelativeToPlayerCount: false,
      recordWin: standing.MatchWins,
      recordLose: standing.MatchLosses,
      recordDraw: standing.MatchDraws,
      points: standing.Points,
      meleeDecklistGuid,
      meleePlayerUsername,
    },
    decklistName,
    exists: !!exists,
    filledPlaceholder: !!exists && !exists.meleeDecklistGuid && !!discoveredGuid,
    entrant,
    hasConflictingEntrant:
      standing.Team.Players.length !== 1 ||
      (decklistInfo?.PlayerId != null && decklistInfo.PlayerId !== entrant.entrantId),
    discoveredGuid,
    previousLabel:
      exists &&
      ((exists.meleeDecklistGuid === discoveredGuid && discoveredGuid) ||
        known?.get(exists.deckId) === entrant.entrantId)
        ? exists.meleePlayerUsername
        : null,
  };

  console.log(`Parsed ${result.exists ? 'existing' : 'new'} decklist: ${result.decklistName}`);

  if (standing.MatchRecord === '0-0-0') {
    additionalInfo.skippedStandings.push(result);
    return undefined;
  }
  if (exists) {
    const claimedDeckIds = (additionalInfo.claimedDeckIds ??= new Set<string>());
    if (claimedDeckIds.has(exists.deckId)) {
      throw new Error(
        `Multiple participants resolve to existing deck ${exists.deckId}. Resolve duplicate participant names or stale tournament rows before re-importing.`,
      );
    }
    claimedDeckIds.add(exists.deckId);
  }
  return result;
};

export const parseStandingsToTournamentDeck2 = async (
  standing: any,
  tournament: Tournament,
  availableDecks: TournamentDeck[],
  requiredDecklistFormat?: string,
): Promise<{
  meleeDecklistGuid?: string;
  meleePlayerUsername?: string;
  oldUsername?: string;
  exists: boolean;
  realDecklistId?: string;
}> => {
  const decklistInfo = toNormalizedDecklistInfo(
    await findDecklistForFormat(standing.Decklists, requiredDecklistFormat),
  );
  const meleeDecklistGuid = decklistInfo?.DecklistId;
  const meleePlayerUsername = standing.Team.Players[0].DisplayName;
  const oldUsername = standing.Team.Players[0].Username;

  const exists = availableDecks.find(d => d.meleeDecklistGuid === meleeDecklistGuid);

  return {
    meleeDecklistGuid,
    meleePlayerUsername,
    oldUsername,
    exists: !!exists,
    realDecklistId: exists?.deckId,
  };
};
