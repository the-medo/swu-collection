import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowDownUp,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Layers,
  LayoutGrid,
  Loader2,
  Search,
  SlidersHorizontal,
  Trophy,
  Users,
} from 'lucide-react';
import { useGlobalSearch } from '@/api/search/useGlobalSearch.ts';
import { BrowseEmpty, BrowsePage } from '@/components/app/global/BrowsePage/BrowsePage.tsx';
import { workspaceStyles } from '@/components/app/global/WorkspacePage/workspaceStyles.ts';
import { Button } from '@/components/ui/button.tsx';
import { cn } from '@/lib/utils.ts';
import { getCardDetailDialogSearch } from '@/components/app/cards/CardDetail/cardDetailSearchParams.ts';
import {
  getDeckCardFilters,
  maxCardFilters,
  searchParams,
  type SearchParams,
} from '../../../../../shared/types/search.ts';
import {
  categories,
  categoryLink,
  deckCardsPatch,
  hitKey,
  hitLink,
  titles,
  useResults,
  type Group,
} from './results.ts';
import { AppearanceDeck, SearchRow } from './SearchRow.tsx';
import { SearchFilters, fieldClass } from './SearchFilters.tsx';
import { ActiveFilters } from './ActiveFilters.tsx';
import { DeckQuery, DeckSuggestion } from './DeckQuery.tsx';
import { rememberSearch, useSearchHistoryKey } from './searchHistory.ts';

const icons = {
  all: LayoutGrid,
  cards: Layers,
  tournaments: Trophy,
  players: Users,
  decks: Layers,
};
const placeholders = {
  all: 'Search SWUBase',
  tournaments: 'Event name, city or country',
  players: 'Melee nickname or SWUBase profile',
};
const hints = {
  cards: 'Find cards by name, text, cost and more.',
  tournaments: 'Explore events by location, format and date.',
  players: 'Find public profiles and tournament appearances.',
  decks: 'Combine cards, players and tournament results.',
};

function Results({ group, params }: { group: Group; params: SearchParams }) {
  const seeAll = group.kind === 'cards' || !params.scope || params.scope === 'all';
  const label = group.kind === 'players' ? 'Melee nicknames' : titles[group.kind];
  const row =
    'group/deck-row flex min-w-0 items-center gap-3 rounded-xl px-2 py-3 hover:bg-[var(--workspace-soft)] sm:px-3';
  return (
    <section
      aria-label={label}
      className={cn(workspaceStyles.panel, 'overflow-hidden px-2 py-1 sm:px-3')}
    >
      {(seeAll || params.scope === 'players') && (
        <div className="flex items-center justify-between gap-2 border-b px-2 py-3">
          <h2 className={workspaceStyles.heading}>{label}</h2>
          {seeAll && (
            <Link
              {...categoryLink(group.kind, params.q ?? '')}
              className="flex items-center gap-1 text-xs font-semibold text-[color:var(--workspace-accent)] hover:underline"
            >
              See all <ArrowRight className="size-3.5" />
            </Link>
          )}
        </div>
      )}
      {group.kind === 'players' && (
        <p className="m-0! px-2 pt-3 text-xs text-muted-foreground">
          Appearances are grouped by display name. Different players can share a name.
        </p>
      )}
      <div className="grid min-w-0 divide-y divide-border/60 py-1">
        {group.items.map(hit =>
          hit.kind === 'cards' ? (
            <Link
              key={hitKey(hit)}
              className={row}
              to="."
              resetScroll={false}
              search={previous => getCardDetailDialogSearch(previous, hit.id)}
            >
              <SearchRow hit={hit} />
            </Link>
          ) : hit.kind === 'tournaments' && hit.appearance?.deckId ? (
            <div key={hitKey(hit)} className="min-w-0">
              <Link className={row} {...hitLink(hit, params)}>
                <SearchRow hit={hit} />
              </Link>
              <AppearanceDeck hit={hit} />
            </div>
          ) : (
            <Link key={hitKey(hit)} className={row} {...hitLink(hit, params)}>
              <SearchRow hit={hit} />
            </Link>
          ),
        )}
      </div>
    </section>
  );
}

export function SearchPage({ params }: { params: SearchParams }) {
  const navigate = useNavigate({ from: '/search' });
  const historyKey = useSearchHistoryKey();
  const scope = params.scope ?? 'all';
  const overview = scope === 'all';
  const empty = overview && !params.q;
  const shortQuery = params.q?.length === 1;
  const [draft, setDraft] = useState(params);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // The app shell scrolls inside main. Sorting and paging keep the same form mounted.
  const scrollToTop = (): void => {
    // Newer browsers return a Promise, which React would treat as an effect cleanup.
    form.current?.closest('main')?.scrollTo({ top: 0 });
  };
  useLayoutEffect(scrollToTop, [params.p, params.orderBy]);
  const change = (patch: SearchParams) => {
    setDraft(previous => ({ ...previous, ...patch, p: undefined }));
    setError('');
  };
  const page = params.p ?? 1;
  const results = useGlobalSearch(params, false, !empty && !shortQuery);
  const { groups, loadingCards, cardError, retryCards, deckSuggestions } = useResults(
    params.q ?? '',
    scope,
    results.data,
    false,
    draft.q ?? '',
  );
  const rules = getDeckCardFilters(draft);
  const suggestions =
    rules.length >= maxCardFilters
      ? []
      : deckSuggestions.filter(card => !rules.some(rule => rule.id === card.id)).slice(0, 5);
  const busy = (!empty && !shortQuery && results.isPending) || loadingCards;
  const timedOut = results.isError && 'status' in results.error && results.error.status === 503;
  const count =
    Object.entries(draft).filter(
      ([k, v]) =>
        v !== undefined &&
        !['q', 'p', 'scope', 'orderBy', 'exactPlayer', 'cards', 'copies', 'board'].includes(k),
    ).length + (draft.cards?.length ?? 0);
  function apply(cardId?: string) {
    const next = {
      ...draft,
      orderBy:
        scope === 'tournaments' && !draft.player?.trim() && params.orderBy === 'placement'
          ? undefined
          : params.orderBy,
      q: cardId ? undefined : draft.q?.trim() || undefined,
      ...(cardId && deckCardsPatch([...rules, { id: cardId }])),
      player: draft.player?.trim() || undefined,
      event: draft.event?.trim() || undefined,
      place: draft.place?.trim() || undefined,
      p: undefined,
    };
    if (overview && !next.q) {
      void navigate({ search: {} });
      return;
    }
    const valid = searchParams.safeParse(next);
    if (!valid.success) {
      setExpanded(true);
      setError(valid.error.issues[0]?.message ?? 'Check the search filters.');
      return;
    }
    rememberSearch(historyKey, scope, draft.q ?? '');
    setExpanded(false);
    scrollToTop();
    void navigate({ search: valid.data });
  }
  return (
    <BrowsePage className={cn(workspaceStyles.theme, 'max-w-6xl')}>
      <form
        ref={form}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          apply();
        }}
        onInvalidCapture={() => setExpanded(true)}
        className="grid min-w-0 grid-cols-1 gap-4"
      >
        <header className="@container relative isolate grid min-w-0 grid-cols-1 gap-4 overflow-hidden rounded-2xl bg-[#17352e] p-4 text-white sm:p-6">
          <img
            src="https://images.swubase.com/headers/search-battle-2e56b8bef2d5.webp"
            alt=""
            width={1000}
            height={500}
            onError={event => {
              event.currentTarget.hidden = true;
            }}
            className={cn(
              'pointer-events-none absolute top-0 -right-[6%] -z-10 h-full w-[115%] max-w-none object-cover',
              '[mask-image:linear-gradient(to_right,transparent_46%,#0003_65%,black_80%)]',
              '@md:-right-[4%] @md:w-[95%] @md:object-[center_34%] @md:[mask-image:linear-gradient(to_right,transparent_22%,black_58%)]',
              '@3xl:-right-[3%] @3xl:w-[66%] @3xl:object-[center_23%] @3xl:[mask-image:linear-gradient(to_right,transparent_4%,black_26%)]',
            )}
          />
          <h1 className="m-0! border-0! p-0! text-2xl! font-semibold! tracking-tight text-white! sm:text-3xl!">
            Search SWUBase
          </h1>
          <div className="flex min-w-0 items-center gap-1 rounded-xl bg-card p-1.5 text-foreground @3xl:w-[45%]">
            {scope === 'decks' ? (
              <DeckQuery
                query={draft.q ?? ''}
                onChange={q => change({ q: q || undefined })}
                cards={suggestions}
                onSelect={apply}
              />
            ) : (
              <>
                <Search className="ml-2 size-5 shrink-0 text-muted-foreground" />
                <input
                  type="search"
                  aria-label="Search query"
                  className="h-10 min-w-0 flex-1 bg-transparent px-2 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  maxLength={100}
                  placeholder={placeholders[scope]}
                  value={draft.q ?? ''}
                  onChange={e => change({ q: e.target.value || undefined })}
                />
              </>
            )}
            <Button type="submit" className="rounded-lg">
              Search
            </Button>
          </div>
        </header>
        <nav
          aria-label="Search categories"
          className="flex flex-wrap gap-0.5 border-b pb-3 sm:gap-1"
        >
          {categories.map(c => {
            const Icon = icons[c];
            return (
              <Link
                key={c}
                {...categoryLink(c, draft.q ?? '', params)}
                aria-current={c === scope ? 'page' : undefined}
                activeOptions={{ exact: true, includeSearch: true }}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium sm:px-4 sm:text-sm',
                  scope === c
                    ? 'bg-[var(--workspace-soft)] text-[color:var(--workspace-accent)]'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                <Icon className="hidden size-4 sm:block" />
                {titles[c]}
              </Link>
            );
          })}
        </nav>
        <div
          className={cn(
            'grid min-w-0 grid-cols-1 items-start gap-5',
            !overview && 'lg:grid-cols-[290px_minmax(0,1fr)]',
          )}
        >
          {!overview && (
            <aside className={cn(workspaceStyles.panel, 'grid min-w-0 grid-cols-1 gap-3 p-4')}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex items-center gap-2 text-sm font-semibold lg:hidden"
                  aria-expanded={expanded}
                  aria-controls="search-filters"
                  onClick={() => setExpanded(!expanded)}
                >
                  <SlidersHorizontal className="size-4" />
                  {expanded ? 'Hide filters' : 'Filters'}
                  {count > 0 ? ` (${count})` : ''}
                </button>
                <span className="hidden items-center gap-2 text-sm font-semibold lg:flex">
                  <SlidersHorizontal className="size-4" />
                  Filters
                </span>
                <Link
                  to="/search"
                  search={{ scope, q: params.q }}
                  onClick={() => {
                    setError('');
                    setDraft({ scope, q: params.q });
                  }}
                  className="ml-auto text-xs text-muted-foreground hover:underline"
                >
                  Reset filters
                </Link>
              </div>
              <div id="search-filters" className={cn(!expanded && 'hidden lg:block')}>
                <SearchFilters
                  value={draft}
                  change={change}
                  eventName={results.data?.eventName}
                  error={error}
                />
              </div>
            </aside>
          )}
          <div className="grid min-w-0 grid-cols-1 gap-4">
            {!overview && <ActiveFilters params={params} eventName={results.data?.eventName} />}
            {!overview && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 break-words text-sm font-medium">
                  {params.player && params.exactPlayer
                    ? `Results for ${params.player}`
                    : params.eventId
                      ? (results.data?.eventName ?? `${titles[scope]} at selected tournament`)
                      : scope === 'decks'
                        ? 'Public decks'
                        : titles[scope]}
                </span>
                <label className="flex items-center gap-2 text-xs">
                  <ArrowDownUp className="size-4" />
                  <span className="sr-only">Sort results</span>
                  <select
                    className={cn(fieldClass, 'w-auto')}
                    value={params.orderBy ?? ''}
                    onChange={e =>
                      void navigate({
                        search: {
                          ...params,
                          orderBy: (e.target.value || undefined) as SearchParams['orderBy'],
                          p: undefined,
                        },
                      })
                    }
                  >
                    <option value="">Best match</option>
                    <option value="recent">
                      {scope === 'decks' ? 'Recently updated' : 'Most recent'}
                    </option>
                    <option value="name">Name A–Z</option>
                    {scope === 'tournaments' && <option value="attendance">Most players</option>}
                    {(scope !== 'tournaments' || params.player) && (
                      <option value="placement">Best placement</option>
                    )}
                  </select>
                </label>
              </div>
            )}
            {params.exactPlayer && params.player && (
              <Link
                className="flex w-fit items-center gap-2 text-sm font-medium text-[color:var(--workspace-accent)] hover:underline"
                {...categoryLink(scope === 'decks' ? 'tournaments' : 'decks', '', params)}
              >
                {scope === 'decks' ? 'See tournament appearances' : 'See public decks'}{' '}
                <ArrowRight className="size-4" />
              </Link>
            )}
            {empty && (
              <div className="grid gap-3 sm:grid-cols-2">
                {categories
                  .filter(c => c !== 'all')
                  .map(c => {
                    const Icon = icons[c];
                    return (
                      <Link
                        key={c}
                        {...categoryLink(c, '')}
                        className={cn(
                          workspaceStyles.panel,
                          'grid gap-2 p-5 hover:bg-[var(--workspace-soft)]',
                        )}
                      >
                        <span className="flex items-center gap-2 font-semibold">
                          <Icon className="size-5 text-[color:var(--workspace-accent)]" />
                          {titles[c]}
                          <ArrowRight className="ml-auto size-4" />
                        </span>
                        <span className="text-sm text-muted-foreground">{hints[c]}</span>
                      </Link>
                    );
                  })}
              </div>
            )}
            {shortQuery && (
              <p role="status" className="text-sm text-muted-foreground">
                {overview
                  ? 'Type at least two characters to search beyond cards.'
                  : 'Enter at least two characters to search.'}
              </p>
            )}
            {busy && (
              <div
                role="status"
                className="flex items-center gap-2 p-4 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                Searching…
              </div>
            )}
            {(results.isError || cardError) && (
              <div role="alert">
                {timedOut ? results.error.message : 'Some results couldn’t load.'}
                <Button
                  type="button"
                  variant="link"
                  onClick={() => {
                    if (results.isError) void results.refetch();
                    if (cardError) void retryCards();
                  }}
                >
                  Try again
                </Button>
              </div>
            )}
            {groups.map(group => (
              <Results key={group.kind} group={group} params={params} />
            ))}
            {!empty &&
              !shortQuery &&
              !busy &&
              !results.isError &&
              !cardError &&
              !groups.length &&
              (suggestions.length && params.q === draft.q?.trim() ? (
                <section
                  aria-label="Card suggestions"
                  className={cn(workspaceStyles.panel, 'grid gap-1 p-3')}
                >
                  <h2 className={cn(workspaceStyles.heading, 'px-2 py-1')}>
                    No matching deck titles
                  </h2>
                  {suggestions.map(card => (
                    <button
                      className="flex items-center gap-2 rounded-lg p-2 hover:bg-[var(--workspace-soft)]"
                      key={card.id}
                      type="button"
                      onClick={() => apply(card.id)}
                    >
                      <DeckSuggestion card={card} />
                    </button>
                  ))}
                </section>
              ) : (
                <BrowseEmpty icon={Search} title="No matches">
                  Try a shorter name or remove a filter.
                </BrowseEmpty>
              ))}
            {!overview && (page > 1 || groups.some(g => g.more)) && (
              <nav
                aria-label="Result pages"
                className="flex items-center justify-center gap-4 text-sm"
              >
                {page > 1 && (
                  <Button asChild variant="outline">
                    <Link to="/search" search={{ ...params, p: page - 1 }}>
                      <ChevronLeft />
                      Previous
                    </Link>
                  </Button>
                )}
                Page {page}
                {groups.some(g => g.more) && (
                  <Button asChild variant="outline">
                    <Link to="/search" search={{ ...params, p: page + 1 }}>
                      Next
                      <ChevronRight />
                    </Link>
                  </Button>
                )}
              </nav>
            )}
          </div>
        </div>
      </form>
    </BrowsePage>
  );
}
