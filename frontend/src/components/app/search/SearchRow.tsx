import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import {
  Award,
  ChevronRight,
  ContactRound,
  Crown,
  Layers,
  Medal,
  ArrowUpRight,
  Shield,
  Star,
  Store,
  Swords,
  Tickets,
  Trophy,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useCardList } from '@/api/lists/useCardList.ts';
import { DeckArtwork } from '@/components/app/decks/DeckArtwork.tsx';
import Flag from '@/components/app/global/Flag.tsx';
import { getCardImageUrl } from '@/components/app/global/cardImageLib.ts';
import { getTournamentTypeLogo } from '@/lib/tournamentTypeLogo.ts';
import { cn } from '@/lib/utils.ts';
import type { EventHit } from '../../../../../shared/types/search.ts';
import type { CountryCode } from '../../../../../server/db/lists.ts';
import { formatDataById } from '../../../../../types/Format.ts';
import { tournamentTypesInfo, type TournamentTypeKey } from '../../../../../types/Tournament.ts';
import type { Result } from './results.ts';

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const date = (value: string) => dateFormat.format(new Date(value));
type TileIcon = LucideIcon | string;
const tournamentIcons = {
  local: Store,
  showdown: Swords,
  ma1: Medal,
  ma2: Award,
  pq: 'PQ',
  open: Tickets,
  sq: Star,
  rq: Shield,
  gc: Crown,
} satisfies Record<TournamentTypeKey, TileIcon>;
const details = (...values: (string | null | undefined)[]) => values.filter(Boolean).join(' · ');

function IconTile({ icon: Icon, label }: { icon: TileIcon; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      title={label}
      className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--workspace-soft)] text-[color:var(--workspace-accent)]"
    >
      {typeof Icon === 'string' ? (
        <span className="text-base font-bold">{Icon}</span>
      ) : (
        <Icon className="size-5!" aria-hidden="true" />
      )}
    </span>
  );
}

function TournamentIcon({ type }: { type: string }) {
  const [failedLogo, setFailedLogo] = useState<string>();
  if (!Object.prototype.hasOwnProperty.call(tournamentIcons, type))
    return <IconTile icon={Trophy} label="Tournament" />;
  const key = type as TournamentTypeKey;
  const label = tournamentTypesInfo[key].name;
  const logo = getTournamentTypeLogo(key);
  if (!logo || logo === failedLogo) return <IconTile icon={tournamentIcons[key]} label={label} />;
  return (
    <img
      src={logo}
      alt={label}
      title={label}
      className="size-10 shrink-0 object-contain"
      onError={() => setFailedLogo(logo)}
    />
  );
}

export function AppearanceDeck({ hit }: { hit: EventHit }) {
  const { data } = useCardList();
  const list = hit.appearance;
  if (!list?.deckId) return null;
  const names = [list.leader, list.secondLeader, list.base]
    .map(id => (id ? data?.cards[id]?.name : null))
    .filter(Boolean)
    .join(' · ');
  return (
    <Link
      to="/decks/$deckId"
      params={{ deckId: list.deckId }}
      aria-label={`View deck for ${hit.name}${names ? ' · ' + names : ''}`}
      className="group/deck-row -mt-1 mb-2 flex min-w-0 items-center gap-3 rounded-xl px-2 py-2 hover:bg-[var(--workspace-soft)] sm:ml-12 sm:px-3"
    >
      <div
        aria-hidden="true"
        className="grid h-12 shrink-0 items-center max-sm:-mx-2 max-sm:scale-80"
      >
        <DeckArtwork
          size="compact"
          leaderId={list.leader}
          leader2Id={list.secondLeader}
          baseId={list.base}
        />
      </div>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="line-clamp-2 text-xs font-medium">{names}</span>
        <span className="flex items-center gap-1 text-xs font-semibold text-[color:var(--workspace-accent)]">
          View deck <ArrowUpRight className="size-3.5" />
        </span>
      </span>
    </Link>
  );
}

function placementLabel(rank: number, attendance: number | null) {
  return attendance && attendance >= rank ? `#${rank} / ${attendance}` : `#${rank}`;
}

export function SearchRow({ hit }: { hit: Result }) {
  const { data } = useCardList();
  const cardName = (id: string | null) => (id ? (data?.cards[id]?.name ?? id) : null);
  let image;
  let location: string | null = null;
  let title = hit.name;
  let subtitle: string;
  let tag: string | undefined;
  const rank = hit.kind === 'tournaments' || hit.kind === 'decks' ? hit.placement : null;
  const record = hit.kind === 'tournaments' ? hit.appearance : undefined;
  const hasRecord = record && record.wins + record.losses + record.draws > 0;
  switch (hit.kind) {
    case 'cards': {
      const card = data?.cards[hit.id];
      const src = getCardImageUrl(card?.variants[hit.variant]?.image?.front);
      image = src ? (
        <img className="h-12 w-10 shrink-0 rounded-md object-contain" src={src} alt="" />
      ) : (
        <IconTile icon={Layers} />
      );
      subtitle = details(
        card?.type,
        card?.set.toUpperCase(),
        card?.cost != null ? `${card.cost} cost` : undefined,
      );
      break;
    }
    case 'tournaments':
      image = <TournamentIcon type={hit.eventType} />;
      location = hit.location;
      subtitle = details(
        date(hit.date),
        hit.venue,
        hit.city,
        hit.location,
        formatDataById[hit.format]?.name,
      );
      tag = hit.placement
        ? placementLabel(hit.placement, hit.attendance)
        : hit.attendance
          ? `${hit.attendance} players`
          : undefined;
      break;
    case 'profiles':
      image = <IconTile icon={ContactRound} />;
      subtitle = 'SWUBase profile';
      break;
    case 'players':
      image = <IconTile icon={UserRound} />;
      subtitle = details(
        `${hit.events} ${hit.events === 1 ? 'tournament' : 'tournaments'}`,
        `Last played ${date(hit.latest)}`,
      );
      tag = hit.best ? `Best #${hit.best}` : undefined;
      break;
    case 'decks': {
      image = (
        <div
          aria-hidden="true"
          className="grid h-12 shrink-0 items-center max-sm:-mx-2 max-sm:scale-80"
        >
          <DeckArtwork
            size="compact"
            leaderId={hit.leader}
            leader2Id={hit.secondLeader}
            baseId={hit.base}
          />
        </div>
      );
      location = hit.eventLocation;
      const identity = details(
        cardName(hit.leader),
        cardName(hit.secondLeader),
        cardName(hit.base),
      );
      title = hit.event
        ? details(hit.author, identity || hit.name)
        : hit.name || identity || 'Untitled deck';
      subtitle = hit.event
        ? details(hit.event, date(hit.date))
        : details(hit.author, identity, formatDataById[hit.format]?.name, date(hit.date));
      tag = hit.placement ? placementLabel(hit.placement, hit.eventAttendance) : undefined;
      break;
    }
  }
  return (
    <>
      {image}
      <span className="grid min-w-0 flex-1 gap-1">
        <span
          className="line-clamp-2 break-words text-sm font-semibold tracking-tight sm:line-clamp-1"
          title={title}
        >
          {title}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {location && (
            <span className="contents" aria-hidden={hit.kind === 'tournaments'}>
              <Flag
                countryCode={location.trim().toUpperCase() as CountryCode}
                className="max-h-4 w-5 shrink-0 rounded-xs object-contain"
              />
            </span>
          )}
          <span className="truncate" title={subtitle}>
            {subtitle}
          </span>
        </span>
      </span>
      {(tag || hasRecord) && (
        <span className="grid shrink-0 justify-items-end gap-1 text-xs tabular-nums">
          {tag && (
            <span
              className={cn(
                'rounded-lg bg-[var(--workspace-soft)] px-2 py-1 font-medium text-[color:var(--workspace-accent)]',
                rank === 1 &&
                  'bg-amber-100 font-bold text-amber-900 dark:bg-amber-400/20 dark:text-amber-200',
                rank === 2 &&
                  'bg-slate-200 font-bold text-slate-800 dark:bg-slate-400/25 dark:text-slate-200',
                rank === 3 &&
                  'bg-orange-100 font-bold text-orange-900 dark:bg-orange-500/20 dark:text-orange-200',
              )}
            >
              {tag}
            </span>
          )}
          {hasRecord && (
            <span className="text-muted-foreground" title="Wins – losses – draws">
              <span aria-hidden="true">
                {record.wins}–{record.losses}–{record.draws}
              </span>
              <span className="sr-only">
                {record.wins} wins, {record.losses} losses, {record.draws} draws
              </span>
            </span>
          )}
        </span>
      )}
      <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
    </>
  );
}
