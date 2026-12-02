import * as React from 'react';
import { CardStatsTabs } from '@/components/app/card-stats';
import { TournamentDeckKeyFloaterRoutes } from '@/components/app/tournaments/TournamentDecks/TournamentDeckKeyFloater.tsx';
import { Route as MetaRoute } from '@/routes/meta';
import LeaderBreakdownLink from '@/components/app/meta/LeaderProfile/LeaderBreakdownLink';
import { Helmet } from 'react-helmet-async';

interface CardStatsTabProps {
  tournamentId?: string;
  metaId?: number;
  tournamentGroupId?: string;
  tournamentIds?: string[];
  route: TournamentDeckKeyFloaterRoutes;
}

const CardStatsTab: React.FC<CardStatsTabProps> = ({
  tournamentId,
  metaId,
  tournamentGroupId,
  tournamentIds,
  route,
}) => {
  const tid = !metaId && !tournamentGroupId ? tournamentId : undefined;

  return (
    <>
      <Helmet title="Card Stats" />
      <CardStatsTabs
        leaderAction={route === MetaRoute ? <LeaderBreakdownLink /> : undefined}
        tournamentId={tid}
        metaId={metaId}
        tournamentGroupId={tournamentGroupId}
        tournamentIds={tournamentIds}
      />
    </>
  );
};

export default CardStatsTab;
