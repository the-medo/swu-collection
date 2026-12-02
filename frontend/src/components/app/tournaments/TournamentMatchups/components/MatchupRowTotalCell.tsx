import {
  MatchupData,
  MatchupDataMap,
  MatchupDisplayMode,
} from '@/components/app/tournaments/TournamentMatchups/types.ts';
import React, { useMemo } from 'react';
import { cn } from '@/lib/utils.ts';
import { getWinrateColorClass } from '@/components/app/tournaments/TournamentMatchups/utils/getWinrateColorClass.ts';

const baseClassName = 'p-2 border text-center w-[70px] text-xs font-semibold';

const RowTotalCell = React.memo(
  ({
    rowKey,
    rowTotal,
    colKeys,
    matchups,
    displayMode,
  }: {
    rowKey: string;
    rowTotal?: MatchupData;
    colKeys: string[];
    matchups: MatchupDataMap;
    displayMode: MatchupDisplayMode;
  }) => {
    // Memoize the row's data calculation
    const rowData = useMemo(() => {
      const rowMatchups = matchups[rowKey];
      if (!rowMatchups) {
        return { className: cn(baseClassName), content: '-' };
      }

      const stats =
        rowTotal ??
        colKeys.reduce(
          (totals, colKey) => {
            if (colKey === rowKey) return totals;

            const matchup = rowMatchups[colKey];
            if (!matchup) return totals;

            totals.wins += matchup.wins;
            totals.losses += matchup.losses;
            totals.gameWins += matchup.gameWins;
            totals.gameLosses += matchup.gameLosses;

            return totals;
          },
          { wins: 0, losses: 0, gameWins: 0, gameLosses: 0 },
        );

      const isMatchMode = displayMode === 'winLoss' || displayMode === 'winrate';
      const displayWins = isMatchMode ? stats.wins : stats.gameWins;
      const displayLosses = isMatchMode ? stats.losses : stats.gameLosses;
      const total = displayWins + displayLosses;

      if (total === 0) {
        return { className: cn(baseClassName), content: '-' };
      }

      const winrate = (displayWins / total) * 100;
      const colorClass = getWinrateColorClass(winrate);

      return {
        className: cn(baseClassName, colorClass),
        content:
          displayMode === 'winLoss' || displayMode === 'gameWinLoss'
            ? `${Math.round(displayWins)}/${Math.round(displayLosses)}`
            : `${winrate.toFixed(1)}%`,
      };
    }, [colKeys, displayMode, matchups, rowKey, rowTotal]);

    return <td className={rowData.className}>{rowData.content}</td>;
  },
);

export default RowTotalCell;
