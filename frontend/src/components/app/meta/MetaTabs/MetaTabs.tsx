import { competitionStyles } from '@/components/app/tournaments/competitionStyles';
import * as React from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { cn } from '@/lib/utils';
import { Route as MetaRoute } from '@/routes/meta';
import { Route as PlanetaryQualifiersRoute } from '@/routes/tournaments/planetary-qualifiers';
import {
  AllDecksTab,
  MatchupsTab,
  MetaAnalysisTab,
  CardStatsTab,
} from '@/components/app/tournaments/TournamentTabs';
import { TournamentData } from '../../../../../../types/Tournament.ts';
import { useMemo } from 'react';
import { DataTable } from '@/components/ui/data-table.tsx';
import {
  TournamentTableColumnsProps,
  useTournamentTableColumns,
} from '@/components/app/tournaments/TournamentList/useTournamentTableColumns.tsx';
import { Badge } from '@/components/ui/badge.tsx';
import { Helmet } from 'react-helmet-async';
import TournamentsDataLoader from '@/components/app/tournaments/TournamentMeta/TournamentsDataLoader.tsx';
import { CircleAlert } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.tsx';

import LeaderProfile from '../LeaderProfile/LeaderProfile';
const tableColumnProps: TournamentTableColumnsProps = {};

export type MetaTabsRoutes = typeof MetaRoute | typeof PlanetaryQualifiersRoute;

export interface MetaTabsProps {
  className?: string;
  metaId: number;
  tournaments: TournamentData[];
  tournamentGroupId?: string;
  route?: MetaTabsRoutes;
}

const MetaTabs: React.FC<MetaTabsProps> = ({
  className,
  metaId,
  tournaments,
  tournamentGroupId,
  route = MetaRoute,
}) => {
  const { page = 'meta', maProfileLeader, formatId } = useSearch({ strict: false });
  const columns = useTournamentTableColumns(tableColumnProps);
  const tournamentIds = useMemo(() => tournaments.map(t => t.tournament.id), [tournaments]);

  const displayCardStatisticsWarning = tournamentGroupId === undefined;

  const cardStatLink = useMemo(
    () => (
      <Link
        to={route.fullPath}
        search={prev => ({
          ...prev,
          maProfileLeader: undefined,
          maProfileBase: undefined,
          maProfileDeckId: undefined,
          page: 'card-stats',
        })}
        aria-current={page === 'card-stats' ? 'page' : undefined}
        className={cn(
          'flex gap-2 items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-all',
          page === 'card-stats'
            ? 'bg-background text-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        Card Statistics
        {displayCardStatisticsWarning && <CircleAlert className="size-4" />}
      </Link>
    ),
    [page, displayCardStatisticsWarning, route.fullPath],
  );

  return (
    <div className={cn('w-full', className)}>
      <div
        className={cn(
          'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 mb-2 rounded-lg bg-muted p-1',
          competitionStyles.tabs,
        )}
        role="navigation"
        aria-label="Analysis views"
      >
        <Link
          to={route.fullPath}
          search={prev => ({
            ...prev,
            maProfileLeader: undefined,
            maProfileBase: undefined,
            maProfileDeckId: undefined,
            page: 'tournaments',
          })}
          aria-current={page === 'tournaments' ? 'page' : undefined}
          className={cn(
            'flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-all',
            page === 'tournaments'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <span>Tournaments</span>
          <Badge variant="secondary" className="ml-4">
            {tournamentIds.length}
          </Badge>
        </Link>
        <Link
          to={route.fullPath}
          search={prev => ({
            ...prev,
            maProfileLeader: undefined,
            maProfileBase: undefined,
            maProfileDeckId: undefined,
            page: 'meta',
          })}
          aria-current={page === 'meta' ? 'page' : undefined}
          className={cn(
            'flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-all',
            page === 'meta'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          Meta Analysis
        </Link>
        <Link
          to={route.fullPath}
          search={prev => ({
            ...prev,
            maProfileLeader: undefined,
            maProfileBase: undefined,
            maProfileDeckId: undefined,
            page: 'matchups',
          })}
          aria-current={page === 'matchups' ? 'page' : undefined}
          className={cn(
            'flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-all',
            page === 'matchups'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          Matchups
        </Link>
        <Link
          to={route.fullPath}
          search={prev => ({
            ...prev,
            maProfileLeader: undefined,
            maProfileBase: undefined,
            maProfileDeckId: undefined,
            page: 'decks',
          })}
          aria-current={page === 'decks' ? 'page' : undefined}
          className={cn(
            'flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-all',
            page === 'decks'
              ? 'bg-background text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          All Decks
        </Link>
        {displayCardStatisticsWarning ? (
          <Tooltip>
            <TooltipTrigger asChild>{cardStatLink}</TooltipTrigger>
            <TooltipContent className="max-w-[350px]">
              These statistics are for the whole meta (from all tournaments, ignoring selected
              "minimal tournament type" above)
            </TooltipContent>
          </Tooltip>
        ) : (
          cardStatLink
        )}
      </div>
      {page === 'tournaments' && (
        <>
          <Helmet title="Tournaments" />
          <h4>Analyzed tournaments</h4>
          <DataTable columns={columns} data={tournaments} />
        </>
      )}
      <TournamentsDataLoader tournaments={tournaments} />
      {page === 'meta' &&
        (route === MetaRoute &&
        typeof maProfileLeader === 'string' &&
        (formatId === 1 || formatId === 6) ? (
          <LeaderProfile leaderId={maProfileLeader} events={tournaments} />
        ) : (
          <MetaAnalysisTab route={route} />
        ))}
      {page === 'matchups' && <MatchupsTab route={route} />}
      {page === 'decks' && <AllDecksTab />}
      {page === 'card-stats' && (
        <CardStatsTab
          tournamentId={metaId ? undefined : tournamentIds[0]}
          metaId={metaId}
          tournamentGroupId={tournamentGroupId}
          tournamentIds={tournamentIds}
          route={route}
        />
      )}
    </div>
  );
};

export default MetaTabs;
