import { Link } from '@tanstack/react-router';
import { Ban, Check, X } from 'lucide-react';
import { useCardList } from '@/api/lists/useCardList.ts';
import { useCountryList } from '@/api/lists/useCountryList.ts';
import { cn } from '@/lib/utils.ts';
import { getDeckCardFilters, type SearchParams } from '../../../../../shared/types/search.ts';
import { formatDataById } from '../../../../../types/Format.ts';
import { tournamentTypesInfo, type TournamentTypeKey } from '../../../../../types/Tournament.ts';
import type { CountryCode } from '../../../../../server/db/lists.ts';
import { deckCardsPatch } from './results.ts';

type Chip = {
  key: string;
  label: string;
  clear: SearchParams;
  action?: 'Include' | 'Exclude';
};

export function ActiveFilters({
  params: s,
  eventName,
}: {
  params: SearchParams;
  eventName?: string;
}) {
  const { data } = useCardList();
  const countries = useCountryList();
  const name = (id: string) => data?.cards[id]?.name ?? id;
  const chips: Chip[] = [];
  const add = (label: string, clear: SearchParams) =>
    chips.push({ key: Object.keys(clear)[0], label, clear });

  if (s.player) {
    add(`${s.exactPlayer ? 'Player' : 'Nickname'} · ${s.player}`, {
      player: undefined,
      exactPlayer: undefined,
      ...(s.scope === 'tournaments' && s.orderBy === 'placement' && { orderBy: undefined }),
    });
  }
  if (s.leader) add(`Leader · ${name(s.leader)}`, { leader: undefined });
  if (s.base) add(`Base · ${name(s.base)}`, { base: undefined });
  const cards = getDeckCardFilters(s);
  for (const card of cards) {
    const copies = card.copies ?? 1;
    const quantity = copies === 1 ? '' : card.exclude ? `Max ${copies - 1}` : `Min ${copies}`;
    const board = card.board === 'main' ? 'Main deck' : card.board === 'side' ? 'Sideboard' : '';
    chips.push({
      key: (card.exclude ? 'exclude-' : 'include-') + card.id,
      action: card.exclude ? 'Exclude' : 'Include',
      label: [name(card.id), quantity, board].filter(Boolean).join(' · '),
      clear: deckCardsPatch(cards.filter(c => c !== card)),
    });
  }
  if (s.eventId) add(eventName ?? 'Selected tournament', { eventId: undefined });
  if (s.event) add(`Tournament · ${s.event}`, { event: undefined });
  if (s.top) add(s.top === 1 ? 'Winner' : `Top ${s.top}`, { top: undefined });
  if (s.format) add(formatDataById[s.format]?.name ?? `Format ${s.format}`, { format: undefined });
  if (s.season) add(`Season ${s.season}`, { season: undefined });
  if (s.eventType)
    add(tournamentTypesInfo[s.eventType as TournamentTypeKey]?.name ?? s.eventType, {
      eventType: undefined,
    });
  if (s.attendance) add(`${s.attendance}+ players`, { attendance: undefined });
  if (s.country)
    add(countries.data?.countries[s.country as CountryCode]?.name ?? s.country, {
      country: undefined,
    });
  if (s.place) add(`Place · ${s.place}`, { place: undefined });
  if (s.from) add(`From ${s.from}`, { from: undefined });
  if (s.until) add(`Through ${s.until}`, { until: undefined });

  if (!chips.length) return null;
  return (
    <div role="group" aria-label="Active filters" className="flex min-w-0 flex-wrap gap-1.5">
      {chips.map(({ key, label, clear, action }) => {
        const excluded = action === 'Exclude';
        const Icon = excluded ? Ban : Check;
        const description = action ? `${action} ${label}` : label;
        return (
          <Link
            key={key}
            to="/search"
            search={{ ...s, ...clear, p: undefined }}
            title={`Remove filter · ${description}`}
            aria-label={`Remove filter · ${description}`}
            className={cn(
              'inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border border-[var(--workspace-border)] bg-[var(--workspace-soft)] px-2.5 py-1 text-xs font-medium text-[color:var(--workspace-accent)] hover:underline',
              excluded &&
                'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200',
            )}
          >
            {action && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
            <span className="min-w-0 wrap-anywhere">{label}</span>
            <X className="size-3.5 shrink-0" aria-hidden="true" />
          </Link>
        );
      })}
    </div>
  );
}
