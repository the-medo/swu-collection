import { hasRole } from '../../../../../shared/lib/auth/roles.ts';
import { summarizeMatch } from './lib/summarizeMatch.ts';
import { isPracticeResult } from '../../../../../shared/lib/statisticsScope.ts';
import { useSession } from '@/lib/auth-client.ts';
import { useGetGameResults } from '@/api/game-results/useGetGameResults.ts';
import { useMemo } from 'react';
import { GameResult } from '../../../../../server/db/schema/game_result.ts';
import { useSearch } from '@tanstack/react-router';
import { format } from 'date-fns';
import { MatchResult } from '@/components/app/statistics/lib/MatchResult.ts';
import { useTeamDataMap } from '@/components/app/statistics/lib/useTeamDataMap.ts';
import { createMatchResultBasedOnGameResult } from '@/components/app/statistics/lib/lib.ts';
import {
  getStatisticsTimestampMs,
  parseStatisticsTimestamp,
} from '@/components/app/statistics/lib/date.ts';
import { MatchType } from '@/components/app/statistics/components/StatisticsFilters/MatchTypeSelector.tsx';

export interface StatisticsHistoryData {
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  games: {
    object: Record<string, GameResult>; // game id is the key
    array: GameResult[]; //sorted game pointers to `.object` property (desc by createdAt)
  };
  matches: {
    object: Record<string, MatchResult>; // match id is the key
    array: MatchResult[]; // sorted match pointers to `.object` property (desc by firstGameCreatedAt)
    byDate: Record<string, MatchResult[]>;
    byLeaderBase: {
      lastPlayed: Record<string, string>;
      matches: Record<string, MatchResult[]>;
    };
    byDeckId: {
      lastPlayed: Record<string, string>;
      matches: Record<string, MatchResult[]>;
    };
    byUserId: {
      lastPlayed: Record<string, string>;
      matches: Record<string, MatchResult[]>;
    };
  };
}

interface UseGameResultsParams {
  datetimeFrom?: string;
  datetimeTo?: string;
  teamId?: string;
}

export const useGameResults = (
  params: UseGameResultsParams = {},
): StatisticsHistoryData | undefined => {
  const { datetimeFrom, datetimeTo, teamId } = params;
  const { sFormatId, sDateRangeFrom, sDateRangeTo, sKarabastFormat, sInTeam, sMatchType } =
    useSearch({
      strict: false,
    });
  const teamDataMap = useTeamDataMap(teamId);
  const selectedMatchType = sMatchType as MatchType | undefined;

  const session = useSession();
  const canViewRecordings = !teamId && hasRole(session.data?.user.role, 'admin');

  const {
    data: gameResultData,
    isLoading,
    isError,
    refetch,
  } = useGetGameResults({
    dateFrom: datetimeFrom,
    dateTo: datetimeTo,
    enabled: !!session.data,
    userId: session.data?.user.id,
    teamId,
  });

  return useMemo(() => {
    if (isLoading || !gameResultData) {
      return {
        isLoading,
        isError,
        refetch: () => {
          void refetch();
        },
        games: {
          object: {},
          array: [],
        },
        matches: {
          object: {},
          array: [],
          byDate: {},
          byLeaderBase: {
            lastPlayed: {},
            matches: {},
          },
          byDeckId: {
            lastPlayed: {},
            matches: {},
          },
          byUserId: {
            lastPlayed: {},
            matches: {},
          },
        },
      };
    }

    const gamesObject: Record<string, GameResult> = {};
    gameResultData.forEach(game => {
      // Exclude bookmark continuations before building history or any aggregates.
      if (game.id && !isPracticeResult(game)) {
        if (!game.createdAt) return;

        const createdAtDateString = format(parseStatisticsTimestamp(game.createdAt), 'yyyy-MM-dd');

        if (datetimeFrom && createdAtDateString < datetimeFrom) return;
        if (datetimeTo && createdAtDateString > datetimeTo) return;
        if (sDateRangeFrom && createdAtDateString < sDateRangeFrom) return;
        if (sDateRangeTo && createdAtDateString > sDateRangeTo) return;

        if (sFormatId && game.otherData?.deckInfo?.formatId !== sFormatId) return;
        if (sKarabastFormat && game.format !== sKarabastFormat) return;
        if (teamId && game.deckId && !teamDataMap.decks[game.deckId]) return;

        // Previously cached replay links must disappear when admin access is removed.
        gamesObject[game.id] =
          !canViewRecordings && game.otherData?.karabastReplay
            ? { ...game, otherData: { ...game.otherData, karabastReplay: undefined } }
            : game;
      }
    });

    // Apply inTeam filter: only keep games whose matchId is shared by 2+ distinct userIds
    if (teamId && Object.values(teamDataMap.members).length > 0) {
      const matchUserCounts: Record<string, Set<string>> = {};
      Object.values(gamesObject).forEach(game => {
        const mid = game.matchId;
        if (!mid) return;
        if (!matchUserCounts[mid]) matchUserCounts[mid] = new Set();
        if (teamDataMap.members[game.userId]) matchUserCounts[mid].add(game.userId);
      });
      const inTeamMatchIds = new Set(
        Object.entries(matchUserCounts)
          .filter(([, users]) => users.size >= 2)
          .map(([mid]) => mid),
      );
      Object.keys(gamesObject).forEach(id => {
        const game = gamesObject[id];

        if (!game.matchId || !inTeamMatchIds.has(game.matchId)) {
          if (sInTeam) {
            // delete it from the object only if the "In-team only" setting is turned ON
            delete gamesObject[id];
          }
        } else {
          gamesObject[id].inTeam = true;
        }
      });
    }

    const gamesArray = Object.values(gamesObject).sort((a, b) => {
      return getStatisticsTimestampMs(b.createdAt) - getStatisticsTimestampMs(a.createdAt);
    });

    const matchesObject: Record<string, MatchResult> = {};

    gamesArray.forEach(game => {
      const series = game.otherData?.karabastReplay?.seriesId;
      let matchId = series ? `karabast-browser:${series}` : game.matchId || `manual-${game.id}`;
      if (!matchesObject[matchId]) {
        matchesObject[matchId] = createMatchResultBasedOnGameResult(
          matchId,
          game,
          teamDataMap.members,
          teamDataMap.profiles,
        );
      } else {
        if (game.inTeam) {
          const existingMatchUserId = matchesObject[matchId]?.games[0]?.userId;
          if (game.userId !== existingMatchUserId) {
            matchesObject[matchId].inTeamOppUserName = teamDataMap.members[game.userId];
            matchesObject[matchId].inTeamOpponent = teamDataMap.profiles[game.userId];
            //we just want to divide this match into two, so it display correctly in statistics - so we create fake ID for this match
            matchId = `inTeam-${matchId}`;

            if (!matchesObject[matchId]) {
              matchesObject[matchId] = createMatchResultBasedOnGameResult(
                matchId,
                game,
                teamDataMap.members,
                teamDataMap.profiles,
              );
              matchesObject[matchId].inTeamOppUserName = teamDataMap.members[existingMatchUserId];
              matchesObject[matchId].inTeamOpponent = teamDataMap.profiles[existingMatchUserId];
            }
          }
        }
      }
      matchesObject[matchId].games.push(game);
    });

    Object.values(matchesObject).forEach(match => {
      match.exclude = match.games.every(g => g.exclude);
      match.manuallyEdited = match.games.some(g => g.manuallyEdited);

      Object.assign(match, summarizeMatch(match.games));

      match.games.sort((a, b) => (a.gameNumber ?? 0) - (b.gameNumber ?? 0));

      const firstGame = match.games.reduce((prev, curr) => {
        return getStatisticsTimestampMs(prev.createdAt) < getStatisticsTimestampMs(curr.createdAt)
          ? prev
          : curr;
      });
      match.firstGameCreatedAt = firstGame.createdAt ?? '';
    });

    let filteredMatchesObject: Record<string, MatchResult> = matchesObject;
    let filteredGamesObject: Record<string, GameResult> = gamesObject;

    if (selectedMatchType && selectedMatchType !== MatchType.ALL) {
      filteredMatchesObject = {};
      Object.entries(matchesObject).forEach(([matchId, match]) => {
        if (match.type !== selectedMatchType) {
          return;
        }

        filteredMatchesObject[matchId] = match;
      });

      filteredGamesObject = {};
      Object.values(filteredMatchesObject).forEach(match => {
        match.games.forEach(game => {
          if (game.id) {
            filteredGamesObject[game.id] = game;
          }
        });
      });
    }

    const filteredGamesArray = Object.values(filteredGamesObject).sort((a, b) => {
      return getStatisticsTimestampMs(b.createdAt) - getStatisticsTimestampMs(a.createdAt);
    });

    const matchesArray = Object.values(filteredMatchesObject).sort((a, b) => {
      return (
        getStatisticsTimestampMs(b.firstGameCreatedAt) -
        getStatisticsTimestampMs(a.firstGameCreatedAt)
      );
    });

    const matchesByDate: Record<string, MatchResult[]> = {};
    matchesArray.forEach(match => {
      if (!match.firstGameCreatedAt) return;
      const date = parseStatisticsTimestamp(match.firstGameCreatedAt);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const dateString = `${year}-${month}-${day}`;

      if (!matchesByDate[dateString]) {
        matchesByDate[dateString] = [];
      }
      matchesByDate[dateString].push(match);
    });

    const matchesByLeaderBase: StatisticsHistoryData['matches']['byLeaderBase'] = {
      lastPlayed: {},
      matches: {},
    };
    const matchesByDeckId: StatisticsHistoryData['matches']['byDeckId'] = {
      lastPlayed: {},
      matches: {},
    };

    const matchesByUserId: StatisticsHistoryData['matches']['byUserId'] = {
      lastPlayed: {},
      matches: {},
    };

    matchesArray.forEach(match => {
      // we don't need to do this in case of simple user statistics, only in team statistics
      if (teamId) {
        const userIds = new Set(match.games.map(g => g.userId));
        userIds.forEach(userId => {
          if (!matchesByUserId.matches[userId]) {
            matchesByUserId.matches[userId] = [];
          }
          matchesByUserId.matches[userId].push(match);

          const currentLastPlayed = matchesByUserId.lastPlayed[userId];
          if (!currentLastPlayed || match.firstGameCreatedAt > currentLastPlayed) {
            matchesByUserId.lastPlayed[userId] = match.firstGameCreatedAt;
          }
        });
      }

      if (match.leaderCardId && match.baseCardKey) {
        const key = `${match.leaderCardId}|${match.baseCardKey}`;
        if (!matchesByLeaderBase.matches[key]) {
          matchesByLeaderBase.matches[key] = [];
        }
        matchesByLeaderBase.matches[key].push(match);

        const currentLastPlayed = matchesByLeaderBase.lastPlayed[key];
        if (!currentLastPlayed || match.firstGameCreatedAt > currentLastPlayed) {
          matchesByLeaderBase.lastPlayed[key] = match.firstGameCreatedAt;
        }
      }

      if (match.deckId) {
        const key = match.deckId;
        if (!matchesByDeckId.matches[key]) {
          matchesByDeckId.matches[key] = [];
        }
        matchesByDeckId.matches[key].push(match);

        const currentLastPlayed = matchesByDeckId.lastPlayed[key];
        if (!currentLastPlayed || match.firstGameCreatedAt > currentLastPlayed) {
          matchesByDeckId.lastPlayed[key] = match.firstGameCreatedAt;
        }
      }
    });

    return {
      isLoading,
      isError,
      refetch: () => {
        void refetch();
      },
      games: {
        object: filteredGamesObject,
        array: filteredGamesArray,
      },
      matches: {
        object: filteredMatchesObject,
        array: matchesArray,
        byDate: matchesByDate,
        byLeaderBase: matchesByLeaderBase,
        byDeckId: matchesByDeckId,
        byUserId: matchesByUserId,
      },
    };
  }, [
    canViewRecordings,
    gameResultData,
    isLoading,
    isError,
    refetch,
    datetimeFrom,
    datetimeTo,
    sDateRangeFrom,
    sDateRangeTo,
    sFormatId,
    sKarabastFormat,
    sInTeam,
    selectedMatchType,
    teamId,
    teamDataMap,
  ]);
};
