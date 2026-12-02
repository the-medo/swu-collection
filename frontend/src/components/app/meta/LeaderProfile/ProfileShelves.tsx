import { useEffect, useMemo, useRef, useState } from 'react';
import { useInView } from 'motion/react';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChartColumnIncreasing } from 'lucide-react';
import { Route } from '@/routes/meta';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from '@/components/ui/dialog';
import TournamentDeckTable from '../../tournaments/TournamentDecks/TournamentDeckTable';
import { getBaseKey } from '../../../../../../shared/lib/basicBases';
import { Button } from '@/components/ui/button';
import { useProfileDecklists } from '@/api/decks/useProfileDecklists';
import { useHubQuery } from '@/api/creators/queries';
import { creatorKeys } from '@/api/creators/keys';
import { hubApi } from '@/api/creators/client';
import { creatorTheme } from '../../creators/creatorStyles';
import { CompactCreationCard } from '../../creators/CreationCards';
import { getCardImageUrl } from '../../global/cardImageLib';
import { selectDefaultVariant } from '../../../../../../server/lib/cards/selectDefaultVariant';
import type { TournamentInfoMap } from '../../tournaments/TournamentMeta/tournamentMetaLib';
import type { TournamentDeckResponse } from '@/api/tournaments/useGetTournamentDecks';
import type { CardListResponse } from '@/api/lists/useCardList';
import { rankProfileDecklists, pct, profileBaseLabel } from './leaderProfileData';

export default function ProfileShelves({
  entries,
  events,
  catalog,
  leaderId,
  baseId,
}: {
  entries: TournamentDeckResponse[];
  events: TournamentInfoMap;
  catalog: CardListResponse;
  leaderId: string;
  baseId?: string;
}) {
  const { maProfileDeckId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [moreDecks, setMoreDecks] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref, { once: true, margin: '200px' });
  const lists = useProfileDecklists(entries, events, visible || !!maProfileDeckId);
  const filter = {
    entityType: 'leader' as const,
    entityId: leaderId,
    pairedBaseId: baseId,
    tags: 'medium:video',
    limit: 6,
  };
  const videos = useHubQuery(creatorKeys.discovery(filter), () => hubApi.discover(filter), visible);
  const { ranked, decklists, publicEntryCount } = useMemo(() => {
    const counts = new Map<string, number>();
    const publicEntries = entries.filter(
      entry => entry.deck?.public === 1 && !!lists.data?.[entry.deck.id],
    );
    for (const { tournamentDeck } of publicEntries) {
      for (const id of lists.data![tournamentDeck.deckId])
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return {
      ranked: [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)),
      decklists: rankProfileDecklists(publicEntries, events),
      publicEntryCount: publicEntries.length,
    };
  }, [entries, lists.data, events]);
  // A bookmarked list can leave the current scope after an import or filter change.
  useEffect(() => {
    if (
      !maProfileDeckId ||
      !lists.isSuccess ||
      decklists.some(entry => entry.deck?.id === maProfileDeckId)
    )
      return;
    void navigate({
      replace: true,
      resetScroll: false,
      search: prev =>
        prev.maProfileDeckId === maProfileDeckId ? { ...prev, maProfileDeckId: undefined } : prev,
    });
  }, [maProfileDeckId, lists.isSuccess, decklists, navigate]);

  const status = lists.isError ? (
    <p role="alert">
      Could not load deck contents.{' '}
      <Button variant="link" onClick={() => void lists.refetch()}>
        Retry
      </Button>
    </p>
  ) : lists.isPending ? (
    <p role="status">Loading decklists…</p>
  ) : null;
  const cardTile = ([id, count]: [string, number]) => {
    const card = catalog.cards[id];
    const variant = card && card.variants[selectDefaultVariant(card) ?? ''];
    const img = getCardImageUrl(variant?.image?.front);
    return (
      <li key={id}>
        <div className="profile-card-art">{img && <img alt="" loading="lazy" src={img} />}</div>
        <span className="profile-card-name">{card?.title ?? id}</span>
        {card?.subtitle && <span className="profile-card-subtitle">{card.subtitle}</span>}
        <small>
          {count} {count === 1 ? 'list' : 'lists'} · {pct(count, publicEntryCount)}
        </small>
      </li>
    );
  };
  const deckRow = ({ deck, tournamentDeck: td }: TournamentDeckResponse) => {
    const event = events[td.tournamentId]?.tournament;
    const player = td.meleePlayerUsername || '—';
    const eventName = event?.name ?? deck?.name;
    return (
      <tr key={td.deckId}>
        <td>
          <button
            type="button"
            className="profile-deck-select"
            aria-haspopup="dialog"
            aria-label={`Open decklist for ${player} at ${eventName ?? 'tournament'}`}
            onClick={event => {
              trigger.current = event.currentTarget;
              void navigate({
                search: prev => ({ ...prev, maProfileDeckId: td.deckId }),
                resetScroll: false,
              });
            }}
          >
            {td.placement != null && td.placement > 0 ? `#${td.placement}` : 'N/A'}
          </button>
        </td>
        <td className="profile-deck-player" title={player}>
          {player}
        </td>
        <td title={eventName ?? undefined}>{eventName}</td>
        {!baseId && (
          <td className="profile-deck-base">
            {profileBaseLabel(getBaseKey(deck?.baseCardId), catalog)}
          </td>
        )}
        <td>
          {td.recordWin}–{td.recordLose}–{td.recordDraw}
        </td>
        <td>
          <time dateTime={event?.date}>
            {event &&
              new Date(event.date).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC',
              })}
          </time>
        </td>
      </tr>
    );
  };
  return (
    <div ref={ref} className="profile-columns">
      <section className="profile-panel" id="profile-cards">
        <div className="profile-section-title flex-wrap">
          <h2>Most played cards</h2>
          <Button variant="outline" size="xs" asChild>
            <Link
              to="/meta"
              search={prev => ({
                ...prev,
                page: 'card-stats',
                csPage: baseId ? 'leader-base' : 'leader',
                csLeaderId: leaderId,
                csBaseId: baseId,
                maProfileLeader: undefined,
                maProfileBase: undefined,
                maProfileDeckId: undefined,
                csDeckId: undefined,
              })}
            >
              <ChartColumnIncreasing size={15} aria-hidden /> Full cards statistics
            </Link>
          </Button>
        </div>
        {status ??
          (decklists.length ? (
            <>
              <p>
                Main deck or sideboard · {publicEntryCount.toLocaleString()} tournament decks with
                public lists
              </p>
              <ul className="profile-card-grid">{ranked.slice(0, 10).map(cardTile)}</ul>
              {ranked.length > 10 && (
                <details>
                  <summary>Show top {Math.min(20, ranked.length)} cards</summary>
                  <ul className="profile-card-grid">{ranked.slice(10, 20).map(cardTile)}</ul>
                </details>
              )}
            </>
          ) : (
            <p>No recorded deck contents in this scope.</p>
          ))}
      </section>
      <div className="profile-panel profile-media">
        <section id="profile-decks">
          <h2>Decklists</h2>
          {status ??
            (decklists.length ? (
              <>
                <table className="profile-deck-table" aria-label="Decklists by placement">
                  <thead>
                    <tr>
                      <th scope="col" aria-sort="ascending">
                        Place
                      </th>
                      <th scope="col">Player</th>
                      <th scope="col">Tournament</th>
                      {!baseId && (
                        <th className="profile-deck-base" scope="col">
                          Base
                        </th>
                      )}
                      <th scope="col">Record</th>
                      <th scope="col">Date</th>
                    </tr>
                  </thead>
                  <tbody>{decklists.slice(0, moreDecks ? 6 : 3).map(deckRow)}</tbody>
                </table>
                {decklists.length > 3 && (
                  <Button
                    variant="link"
                    size="xs"
                    aria-expanded={moreDecks}
                    onClick={() => setMoreDecks(!moreDecks)}
                  >
                    {moreDecks
                      ? 'Show fewer lists'
                      : `Show ${Math.min(6, decklists.length) - 3} more lists`}
                  </Button>
                )}
              </>
            ) : (
              <p>No public decklists in this scope.</p>
            ))}
        </section>
        <Dialog
          open={!!maProfileDeckId}
          onOpenChange={open => {
            if (!open)
              void navigate({
                search: prev => ({ ...prev, maProfileDeckId: undefined }),
                resetScroll: false,
              });
          }}
        >
          <DialogContent
            className="flex h-[94dvh] w-[96vw] max-w-[96vw] flex-col gap-3 p-3 sm:p-5"
            onCloseAutoFocus={event => {
              if (trigger.current?.isConnected) {
                event.preventDefault();
                trigger.current.focus({ preventScroll: true });
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>Decklists</DialogTitle>
              <DialogDescription>
                {catalog.cards[leaderId]?.title}
                {baseId && ' · ' + profileBaseLabel(baseId, catalog)}
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-auto">
              {status ??
                (decklists.length ? (
                  <TournamentDeckTable
                    decks={decklists}
                    deckIdSearchParam="maProfileDeckId"
                    listIsPrepared
                    compact
                  />
                ) : (
                  <p>No public decklists in this scope.</p>
                ))}
            </div>
          </DialogContent>
        </Dialog>
        <section id="profile-videos">
          <div className="profile-section-title">
            <h2>Related videos</h2>
            <span>All dates</span>
          </div>
          {videos.isPending ? (
            <p role="status">Loading videos…</p>
          ) : videos.isError ? (
            <p role="alert">
              Could not load videos.{' '}
              <Button variant="link" onClick={() => void videos.refetch()}>
                Retry
              </Button>
            </p>
          ) : videos.data?.items.length ? (
            <div className={`profile-videos ${creatorTheme}`}>
              {videos.data.items.map(item => (
                <CompactCreationCard key={item.id} item={item} layout="tile" />
              ))}
            </div>
          ) : (
            <p>No published videos linked to this {baseId ? 'pairing' : 'leader'}.</p>
          )}
        </section>
      </div>
    </div>
  );
}
