import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useCardList } from '@/api/lists/useCardList';
import { RefreshCw } from 'lucide-react';
import type { useUserTournaments } from '@/api/user/useUserTournaments.ts';
import { useRefreshUserTournaments } from '@/api/user/useRefreshUserTournaments.ts';
import { useUser } from '@/hooks/useUser.ts';
import { Button } from '@/components/ui/button.tsx';
import { cn } from '@/lib/utils.ts';
import { TournamentHistory } from '@/components/app/melee-profiles/TournamentHistory';
import { tournamentResult } from '@/components/app/melee-profiles/results';
import type { UserMeleeTournamentsResponse } from '../../../../../../shared/types/UserMeleeTournaments';

function SavedHistory({ data }: { data: UserMeleeTournamentsResponse }) {
  const { data: catalog } = useCardList();
  const rows = useMemo(
    () => data.tournaments.map(row => tournamentResult(row, catalog?.cards ?? {})),
    [data.tournaments, catalog],
  );
  return (
    <div className="mp-root mp-embedded">
      <TournamentHistory rows={rows} summary={data.stats} />
    </div>
  );
}

export function UserTournamentsTab({
  userId,
  query,
}: {
  userId: string;
  query: ReturnType<typeof useUserTournaments>;
}) {
  const owner = useUser()?.id === userId;
  const refresh = useRefreshUserTournaments(userId);
  const [now, setNow] = useState(Date.now);
  const nextRefreshAt = query.data?.nextRefreshAt ? Date.parse(query.data.nextRefreshAt) : 0;
  useEffect(() => {
    if (nextRefreshAt <= now) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, nextRefreshAt - Date.now()) + 50,
    );
    return () => window.clearTimeout(timer);
  }, [nextRefreshAt, now]);
  const coolingDown = nextRefreshAt > now;

  if (query.isPending) return <p role="status">Loading tournaments…</p>;
  if (query.isError)
    return (
      <div role="alert" className="space-y-3">
        <p>{query.error.message}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          Retry
        </Button>
      </div>
    );
  const { tournaments, lastRefreshedAt, connected } = query.data;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {!connected ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">
          {owner ? (
            <>
              Connect your Melee account in{' '}
              <Link className="underline" to="/settings" search={{ page: 'integrations' }}>
                Settings → Integrations
              </Link>{' '}
              to add your tournament results.
            </>
          ) : (
            'This player has not connected a Melee account.'
          )}
        </p>
      ) : (
        <>
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-3 p-1',
              !owner && 'order-last',
            )}
          >
            <div className="text-xs text-muted-foreground">
              {owner && <p>Refreshed results appear on your public profile.</p>}
              {lastRefreshedAt
                ? `Last refreshed ${new Date(lastRefreshedAt).toLocaleString()}`
                : 'No results refreshed yet.'}
            </div>
            {owner && (
              <Button
                variant="outline"
                disabled={refresh.isPending || coolingDown}
                onClick={() => refresh.mutate()}
              >
                <RefreshCw
                  className={cn('mr-2 size-4', refresh.isPending && 'animate-spin')}
                  aria-hidden="true"
                />
                {refresh.isPending
                  ? 'Refreshing…'
                  : coolingDown
                    ? 'Refresh available shortly'
                    : 'Refresh from Melee'}
              </Button>
            )}
          </div>
          {refresh.isError && (
            <p role="alert" className="text-sm text-destructive">
              {refresh.error.message}
            </p>
          )}
          {refresh.isSuccess && (
            <p role="status" className="text-sm text-muted-foreground">
              Tournament results updated.
            </p>
          )}
          {tournaments.length > 0 ? (
            <SavedHistory data={query.data} />
          ) : (
            <p className="rounded-lg border p-6 text-sm text-muted-foreground">
              {lastRefreshedAt
                ? 'No results found for tournaments set up in SWUBASE.'
                : owner
                  ? 'Refresh from Melee to load your tournament history.'
                  : 'This player has not refreshed their tournament history yet.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
