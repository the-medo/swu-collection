import { useMemo, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Helmet } from 'react-helmet-async';
import { Route } from '@/routes/meta';
import { useCardList, type CardListResponse } from '@/api/lists/useCardList';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useTournamentMetaStore } from '../../tournaments/TournamentMeta/useTournamentMetaStore';
import type { TournamentData } from '../../../../../../types/Tournament';
import { getBaseKey, baseSpecialNameValues } from '../../../../../../shared/lib/basicBases';
import { pct, buildLeaderProfile, projectMatchups } from './leaderProfileData';
import type { MetaInfo } from '../../tournaments/TournamentMeta/MetaInfoSelector';
import ProfileHeader from './ProfileHeader';
import ProfileMatchups from './ProfileMatchups';
import ProfileShelves from './ProfileShelves';
import './leaderProfile.css';

const overviewSearch = <T extends object>(prev: T) => ({
  ...prev,
  page: 'meta' as const,
  maProfileLeader: undefined,
  maProfileBase: undefined,
  maProfileDeckId: undefined,
});

export default function LeaderProfile({
  leaderId,
  events,
}: {
  leaderId: string;
  events: TournamentData[];
}) {
  const store = useTournamentMetaStore(),
    cards = useCardList(),
    client = useQueryClient();
  const search = Route.useSearch();
  if (cards.isError || store.error)
    return (
      <div role="alert">
        Could not load this profile.{' '}
        <Button
          variant="link"
          onClick={() => {
            void cards.refetch();
            void client.refetchQueries({ queryKey: ['tournaments-bulk'], type: 'active' });
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (
    !cards.data ||
    !store.isLoaded ||
    store.tournamentIds.length !== events.length ||
    events.some(
      e => store.tournaments[e.tournament.id]?.tournament.updatedAt !== e.tournament.updatedAt,
    )
  )
    return (
      <Skeleton role="status" className="h-52 p-4">
        Loading leader profile…
      </Skeleton>
    );
  if (
    cards.data.cards[leaderId]?.type !== 'Leader' ||
    (search.maProfileBase &&
      !baseSpecialNameValues.has(search.maProfileBase) &&
      cards.data.cards[search.maProfileBase]?.type !== 'Base')
  )
    return (
      <p>
        Unknown leader or base.{' '}
        <Link className="underline" to="/meta" search={overviewSearch}>
          Return to Meta Analysis
        </Link>
      </p>
    );
  return <Profile key={leaderId} leaderId={leaderId} catalog={cards.data} store={store} />;
}

function Profile({
  leaderId,
  catalog,
  store,
}: {
  leaderId: string;
  catalog: CardListResponse;
  store: ReturnType<typeof useTournamentMetaStore>;
}) {
  const { maProfileBase: baseId, maMetaPart: part = 'all', formatId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [opponentGrouping, setOpponentGrouping] = useState<MetaInfo>('leaders');
  const leader = catalog.cards[leaderId]!;
  const profile = useMemo(
    () => buildLeaderProfile(store.decks, store.matches, store.tournaments, leaderId, part),
    [store.decks, store.matches, store.tournaments, leaderId, part],
  );
  const entries = useMemo(
    () =>
      baseId
        ? profile.entries.filter(x => getBaseKey(x.deck?.baseCardId) === baseId)
        : profile.entries,
    [profile, baseId],
  );
  const data = useMemo(
    () => projectMatchups(profile, baseId, opponentGrouping, catalog),
    [profile, baseId, opponentGrouping, catalog],
  );
  const eventDates = useMemo(
    () =>
      Object.values(store.tournaments)
        .filter(t => t.tournament.imported)
        .map(t => t.tournament.date)
        .sort(),
    [store.tournaments],
  );
  const dates = useMemo(() => {
    const dates = eventDates;
    if (!dates.length) return '';
    const formatter = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const first = formatter.format(new Date(dates[0]));
    const last = formatter.format(new Date(dates[dates.length - 1]));
    return first === last ? first : first + ' – ' + last;
  }, [eventDates]);
  const onBase = (base: string) =>
    void navigate({
      search: prev => ({ ...prev, maProfileBase: base, maProfileDeckId: undefined }),
    });
  const { wins, losses, draws } = data.total;
  const stats = [
    [
      'Meta share',
      pct(entries.length, profile.field),
      entries.length.toLocaleString() +
        ' of ' +
        profile.field.toLocaleString() +
        ' tournament decks',
    ],
    [
      'Deck entries',
      entries.length.toLocaleString(),
      'Across ' +
        new Set(entries.map(e => e.tournamentDeck.tournamentId)).size +
        ' of ' +
        eventDates.length +
        ' imported events',
    ],
    [
      'Match win rate',
      pct(wins, wins + losses),
      wins.toLocaleString() +
        'W · ' +
        losses.toLocaleString() +
        'L · ' +
        draws.toLocaleString() +
        'D',
    ],
    [
      'Top 8 finishes',
      entries
        .filter(
          e =>
            e.tournamentDeck.placement != null &&
            e.tournamentDeck.placement >= 1 &&
            e.tournamentDeck.placement <= 8,
        )
        .length.toLocaleString(),
      'Placements 1–8 in this scope',
    ],
  ];
  return (
    <article className="leader-profile">
      <Helmet title={leader.title} />
      <ProfileHeader
        profile={profile}
        catalog={catalog}
        baseId={baseId}
        dates={dates}
        part={part}
        onBase={onBase}
      />
      <dl className="profile-stats">
        {stats.map(([label, value, hint]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            <small>{hint}</small>
          </div>
        ))}
      </dl>
      <ProfileShelves
        entries={entries}
        events={store.tournaments}
        catalog={catalog}
        leaderId={leaderId}
        baseId={baseId}
      />
      <ProfileMatchups
        key={[leaderId, baseId, part].join('|')}
        data={data}
        catalog={catalog}
        formatId={formatId}
        opponentGrouping={opponentGrouping}
        onOpponentGroupingChange={setOpponentGrouping}
        onBase={onBase}
      />
    </article>
  );
}
