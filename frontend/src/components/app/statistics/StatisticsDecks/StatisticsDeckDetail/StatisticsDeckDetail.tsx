import { useSearch } from '@tanstack/react-router';
import { useMemo } from 'react';
import { calculateDeckStatistics } from '@/components/app/statistics/lib/deckLib.ts';
import DeckInfoThumbnail from '@/components/app/statistics/StatisticsDecks/StatisticsDeckLists/DeckInfoThumbnail.tsx';
import * as React from 'react';
import StatisticsSubpageTabs from '@/components/app/statistics/components/StatisticsSubpageTabs/StatisticsSubpageTabs.tsx';
import SubpageMatches from '@/components/app/statistics/components/SubpageMatches/SubpageMatches.tsx';
import SubpageCardStats from '@/components/app/statistics/components/SubpageCardStats/SubpageCardStats.tsx';
import SubpageMatchups from '@/components/app/statistics/components/SubpageMatchups/SubpageMatchups.tsx';
import SubpageDecklist from '@/components/app/statistics/components/SubpageDecklist/SubpageDecklist.tsx';
import { MatchResult } from '@/components/app/statistics/lib/MatchResult.ts';
import { getDeckKeyFromDeckStatistics } from '@/components/app/statistics/lib/lib.ts';

interface StatisticsDeckDetailProps {
  teamId?: string;
  matches: MatchResult[];
}

const StatisticsDeckDetail: React.FC<StatisticsDeckDetailProps> = ({ teamId, matches = [] }) => {
  const { sDeckId, sSubpage } = useSearch({ strict: false });

  const deck = useMemo(() => {
    if (!sDeckId) return;
    return calculateDeckStatistics(sDeckId, matches);
  }, [sDeckId, matches]);

  if (!deck) {
    return <>Unknown deck</>;
  }

  return (
    <>
      <DeckInfoThumbnail teamId={teamId} statistics={deck} statSectionVariant="horizontal" />
      <StatisticsSubpageTabs className="mt-4" type="deck" />
      <div className="mt-4">
        {sSubpage === 'matches' && <SubpageMatches matches={matches} />}
        {sSubpage === 'card-stats' && (
          <SubpageCardStats matches={matches} recordedDeckId={teamId ? undefined : deck.deckId} />
        )}
        {sSubpage === 'matchups' && (
          <SubpageMatchups matches={matches} matrixKey={getDeckKeyFromDeckStatistics(deck)} />
        )}
        {sSubpage === 'decklist' && <SubpageDecklist deckStatistics={deck} />}
        {!sSubpage && <SubpageMatches matches={matches} />}
      </div>
    </>
  );
};

export default StatisticsDeckDetail;
