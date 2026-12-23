import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button.tsx';
import * as React from 'react';
import TournamentPageHeader from '@/components/app/tournaments/TournamentPageHeader';
import TournamentNavigation from '@/components/app/tournaments/TournamentNavigation/TournamentNavigation.tsx';
import TournamentFilters from '@/components/app/tournaments/TournamentFilters/TournamentFilters.tsx';
import TournamentList from '@/components/app/tournaments/TournamentList/TournamentList.tsx';
import { Link, useSearch } from '@tanstack/react-router';
import { useMemo } from 'react';
import { GetTournamentsRequest } from '@/api/tournaments/useGetTournaments.ts';

const TournamentsAll: React.FC = () => {
  const {
    formatId = 1,
    metaId,
    tfType,
    tfContinent,
    tfDateFrom,
    tfSort,
    tfOrder,
    tfShowFuture,
  } = useSearch({ from: '__root__' });

  const fltrs: GetTournamentsRequest = useMemo(() => {
    // Get today's date for filtering
    const today = new Date();

    return {
      format: formatId,
      meta: metaId,
      type: tfType,
      continent: tfContinent,
      date: tfDateFrom,
      // When tfShowFuture is false, set maxDate to today to show only past tournaments
      maxDate: tfShowFuture === true ? undefined : today,
      sort: tfSort,
      order: tfOrder,
    };
  }, [formatId, metaId, tfType, tfContinent, tfDateFrom, tfSort, tfOrder, tfShowFuture]);

  return (
    <>
      <TournamentNavigation />
      <TournamentPageHeader title="Tournaments" />
      <div className="mb-3">
        <Button asChild size="sm" variant="outline">
          <Link to="/search" search={{ scope: 'tournaments' }}>
            <Search /> Search tournaments
          </Link>
        </Button>
      </div>
      <TournamentFilters />
      <TournamentList params={fltrs} />
    </>
  );
};

export default TournamentsAll;
