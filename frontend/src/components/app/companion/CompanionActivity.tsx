import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, ChevronRight, CirclePlay, Layers3, Users, Video } from 'lucide-react';
import { useCompanionOverview } from '@/api/companion/useCompanionOverview';
import { useCompanionRoster } from '@/api/companion/useCompanionRoster';
import { useTeams } from '@/api/teams/useTeams';
import { getCardImageUrl } from '@/components/app/global/cardImageLib';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// Never keep personal lists visible after an account or access change.
function temporarilyUnavailable(error: Error | null) {
  const status = error && 'status' in error ? error.status : undefined;
  return status === undefined || status === 429 || (typeof status === 'number' && status >= 500);
}

const presence = { available: 'Available', playing: 'Playing', busy: 'Busy', offline: 'Offline' };
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function Retry({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="cp-message">
      Couldn’t load this list.
      <Button className="ml-1" size="sm" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function Teammates({ owner }: { owner: string }) {
  const [selected, select] = useState<string>();
  const teams = useTeams();
  const team = teams.data?.find(t => t.id === selected) ?? teams.data?.[0];
  const roster = useCompanionRoster(owner, team?.id);
  const delayed = !!roster.data && roster.isRefetchError && temporarilyUnavailable(roster.error);
  const members = roster.data
    ?.slice()
    .sort((a, b) => Number(a.state === 'offline') - Number(b.state === 'offline'));
  return (
    <section className="cp-card" aria-label="Teammates">
      <div className="cp-card-title">
        <Users />
        <h3>Teammates</h3>
        {team && teams.data && teams.data.length > 1 ? (
          <Select value={team.id} onValueChange={select}>
            <SelectTrigger
              aria-label="Choose team"
              className="ml-auto h-8 w-auto min-w-0 max-w-[48%] gap-1 px-2 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {teams.data.map(t => (
                <SelectItem value={t.id} key={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          team && (
            <span
              className="ml-auto truncate text-xs font-normal text-muted-foreground"
              title={team.name}
            >
              {team.name}
            </span>
          )
        )}
      </div>
      {teams.isError && !teams.data ? (
        <Retry onRetry={() => void teams.refetch()} />
      ) : teams.isPending ? (
        <p className="cp-message" role="status">
          Loading teams…
        </p>
      ) : !team ? (
        <p className="cp-message">Join a team to see who’s on Karabast.</p>
      ) : roster.data === null || (roster.isError && !delayed) ? (
        <Retry
          onRetry={() => {
            void teams.refetch();
            void roster.refetch();
          }}
        />
      ) : !members ? (
        <p className="cp-message" role="status">
          Loading teammates…
        </p>
      ) : !members.length ? (
        <p className="cp-message">You’re the first member. Invite someone to play.</p>
      ) : (
        <ul className="cp-roster">
          {members.map(({ id, name, image, state }) => (
            <li key={id} className="cp-row">
              <Avatar aria-hidden className="size-8">
                <AvatarImage alt="" src={image ?? undefined} />
                <AvatarFallback>{name[0]}</AvatarFallback>
              </Avatar>
              <span className="truncate font-medium">{name}</span>
              <span className="cp-state" data-state={state}>
                {presence[state]}
              </span>
            </li>
          ))}
        </ul>
      )}
      {delayed && (
        <p role="status" className="text-xs text-muted-foreground">
          Showing last known status. Reconnecting…
        </p>
      )}
      {team ? (
        <Link
          className="cp-footer"
          to="/teams/$teamId"
          params={{ teamId: team.id }}
          search={{ teamTab: 'members' }}
        >
          Team members <ArrowRight />
        </Link>
      ) : (
        <Link className="cp-footer" to="/teams">
          Find a team <ArrowRight />
        </Link>
      )}
    </section>
  );
}

export function CompanionActivity({ owner }: { owner: string }) {
  const overview = useCompanionOverview(owner);
  const delayed =
    !!overview.data && overview.isRefetchError && temporarilyUnavailable(overview.error);
  const pending =
    overview.data === null || (overview.isError && !delayed) ? (
      <Retry onRetry={() => void overview.refetch()} />
    ) : overview.isPending ? (
      <p className="cp-message" role="status">
        Loading games…
      </p>
    ) : null;
  return (
    <>
      {delayed && (
        <p className="mt-4 text-sm text-muted-foreground" role="status">
          Showing the last decks and replays we could load. Retrying automatically.
        </p>
      )}
      <div className="cp-grid">
        <section className="cp-card" aria-label="Recently played decks">
          <h3 className="cp-card-title">
            <Layers3 />
            Recently played decks
          </h3>
          {pending ??
            (overview.data?.decks.length ? (
              overview.data.decks.map(({ id, name, image, leader, base }) => (
                <Link key={id} className="cp-row" to="/decks/$deckId" params={{ deckId: id }}>
                  <Avatar className="h-9 w-[52px] rounded-md">
                    <AvatarImage alt="" className="object-cover" src={getCardImageUrl(image)} />
                    <AvatarFallback className="rounded-md">
                      <Layers3 size={16} />
                    </AvatarFallback>
                  </Avatar>
                  <span className="min-w-0">
                    <b>{name}</b>
                    <small>{[leader, base].filter(Boolean).join(' · ') || 'View deck'}</small>
                  </span>
                  <ChevronRight className="ml-auto" />
                </Link>
              ))
            ) : (
              <p className="cp-message">Play a SWUBase deck on Karabast to see it here.</p>
            ))}
          <Link className="cp-footer" to="/decks/your">
            Your decks <ArrowRight />
          </Link>
        </section>
        <Teammates owner={owner} />
        <section className="cp-card" aria-label="Latest replays">
          <h3 className="cp-card-title">
            <Video />
            Latest replays
          </h3>
          {pending ??
            (overview.data?.replays.length ? (
              overview.data.replays.map(({ id, leader, opponent, winner, playedAt }) => (
                <Link
                  key={id}
                  className="cp-row"
                  to="/crossfire/karabast/$resultId"
                  params={{ resultId: id }}
                >
                  <span className="cp-result" data-win={winner}>
                    {winner === null ? 'Draw' : winner ? 'Win' : 'Loss'}
                  </span>
                  <span className="min-w-0">
                    <b>
                      {leader || 'You'} vs {opponent || 'opponent'}
                    </b>
                    <small>
                      <time dateTime={playedAt}>{dateFormat.format(new Date(playedAt))}</time>
                    </small>
                  </span>
                  <CirclePlay className="ml-auto" />
                  <span className="sr-only">Watch replay</span>
                </Link>
              ))
            ) : (
              <p className="cp-message">
                Turn on Game recording before a match and play through round two to save a replay.
              </p>
            ))}
          <Link className="cp-footer" to="/statistics/history">
            Match history <ArrowRight />
          </Link>
        </section>
      </div>
    </>
  );
}
