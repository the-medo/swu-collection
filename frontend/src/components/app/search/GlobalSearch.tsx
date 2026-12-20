import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, CornerDownLeft, Loader2, Search, SlidersHorizontal } from 'lucide-react';
import { useGlobalSearch } from '@/api/search/useGlobalSearch.ts';
import { Button } from '@/components/ui/button.tsx';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.tsx';
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command.tsx';
import { getCardDetailDialogSearch } from '@/components/app/cards/CardDetail/cardDetailSearchParams.ts';
import { workspaceStyles } from '@/components/app/global/WorkspacePage/workspaceStyles.ts';
import { cn } from '@/lib/utils.ts';
import {
  categories,
  categoryLink,
  hitKey,
  hitLink,
  scopeFor,
  titles,
  useResults,
  type Category,
  type Result,
} from './results.ts';
import { SearchRow } from './SearchRow.tsx';
import { CardResults } from './CardResults.tsx';
import { DeckSuggestion } from './DeckQuery.tsx';
import { RecentSearches } from './RecentSearches.tsx';
import { rememberSearch, useSearchHistoryKey } from './searchHistory.ts';

export function SearchTrigger({
  open,
  mode,
}: {
  open: () => void;
  mode: 'mobile' | 'sidebar' | 'collapsed';
}) {
  const full = mode === 'sidebar';
  return (
    <Button
      type="button"
      onClick={open}
      aria-label="Search SWUBase"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+k Meta+k"
      title="Search SWUBase (Ctrl / ⌘ K)"
      variant={full ? 'outline' : 'ghost'}
      size={full ? 'default' : 'icon'}
      className={cn(
        'rounded-xl',
        full
          ? 'w-full justify-start gap-2 bg-card px-3 text-xs text-muted-foreground'
          : mode === 'mobile'
            ? 'ml-auto size-11 shrink-0'
            : 'size-8 text-[color:var(--nav-accent)]',
      )}
    >
      <Search className={mode === 'mobile' ? 'size-5!' : undefined} />
      {full && (
        <>
          Search SWUBase
          <kbd className="ml-auto rounded border px-1.5 py-0.5 font-sans text-[10px]">
            {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}K
          </kbd>
        </>
      )}
    </Button>
  );
}

export function GlobalSearch({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.altKey ||
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== 'k'
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input, textarea, select, [role=dialog]'))
      )
        return;
      e.preventDefault();
      setOpen(true);
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [setOpen]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={e => {
          previous.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          e.preventDefault();
          (e.target as HTMLElement).querySelector<HTMLInputElement>('[cmdk-input]')?.focus();
        }}
        onCloseAutoFocus={e => {
          e.preventDefault();
          previous.current?.focus({ preventScroll: true });
        }}
        className={cn(
          workspaceStyles.theme,
          'flex h-[min(680px,85dvh)] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl p-0 max-lg:h-dvh max-lg:max-h-dvh max-lg:w-full max-lg:max-w-none max-lg:rounded-none max-lg:border-none max-lg:pt-[env(safe-area-inset-top)] max-lg:pb-[env(safe-area-inset-bottom)]',
        )}
      >
        <DialogTitle className="sr-only">Search SWUBase</DialogTitle>
        <Palette close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Palette({ close }: { close: () => void }) {
  const historyKey = useSearchHistoryKey();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<Category>('all');
  const q = text.trim();
  const [debounced, setDebounced] = useState('');
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(q), 220);
    return () => window.clearTimeout(timer);
  }, [q]);
  const remote = q.length >= 2 && category !== 'cards';
  const ready = remote && q === debounced;
  const results = useGlobalSearch(
    { scope: category === 'cards' ? 'all' : category, q },
    true,
    ready,
  );
  const { groups, loadingCards, cardError, retryCards, deckSuggestions } = useResults(
    q,
    category,
    ready ? results.data : undefined,
    true,
  );
  const pending = (remote && (!ready || results.isPending)) || loadingCards;
  const showError = ready && results.isError;

  function select(hit: Result) {
    rememberSearch(historyKey, category, q);
    close();
    if (hit.kind === 'cards') {
      void navigate({
        to: '.',
        resetScroll: false,
        search: previous => getCardDetailDialogSearch(previous, hit.id),
      });
    } else {
      void navigate(hitLink(hit));
    }
  }
  function more(target: Category | 'profiles') {
    rememberSearch(historyKey, scopeFor(target), q);
    close();
    void navigate(categoryLink(target, q));
  }
  return (
    <Command
      label="Search SWUBase"
      loop
      shouldFilter={false}
      onKeyDownCapture={e => {
        // Let Enter on a focused button activate that button instead of cmdk's highlighted result.
        if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) e.stopPropagation();
      }}
      className="min-h-0 flex-1 bg-card [&_[cmdk-input-wrapper]]:h-15 [&_[cmdk-input-wrapper]]:shrink-0 [&_[cmdk-input-wrapper]]:px-5 [&_[cmdk-input-wrapper]]:pr-14"
    >
      <CommandInput
        ref={input}
        value={text}
        onValueChange={setText}
        maxLength={100}
        className="h-12 text-base"
        placeholder="Search cards, tournaments, players, decks…"
      />
      <div
        className="flex shrink-0 gap-0.5 overflow-x-auto border-y px-2 py-2 sm:gap-1 sm:px-4"
        role="group"
        aria-label="Search categories"
      >
        {categories.map(c => (
          <button
            type="button"
            key={c}
            aria-pressed={category === c}
            className="shrink-0 rounded-lg px-2 py-2 text-xs font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-[var(--workspace-soft)] aria-pressed:text-[color:var(--workspace-accent)] sm:px-3 sm:text-sm"
            onClick={() => {
              setCategory(c);
              input.current?.focus();
            }}
          >
            {titles[c]}
          </button>
        ))}
      </div>
      <CommandList className="min-h-0 max-h-none flex-1 overscroll-contain p-2 sm:p-3 [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider">
        {!q && historyKey && (
          <RecentSearches
            key={historyKey}
            storageKey={historyKey}
            category={category}
            focusInput={() => input.current?.focus()}
            onSelect={item => {
              setCategory(item.category);
              setText(item.q);
              input.current?.focus();
            }}
          />
        )}
        {!q && (
          <CommandGroup heading="Explore">
            {categories
              .filter(c => c !== 'all')
              .filter(c => c === category || category === 'all')
              .map(c => (
                <CommandItem
                  key={c}
                  value={c}
                  onSelect={() => more(c)}
                  className="cursor-pointer items-center gap-3 rounded-xl p-3"
                >
                  <Search className="text-[color:var(--workspace-accent)]" />
                  {titles[c]}
                  <span className="ml-auto truncate text-xs text-muted-foreground">
                    {
                      {
                        cards: 'Advanced card search',
                        tournaments: 'Events and locations',
                        players: 'Nicknames and profiles',
                        decks: 'Leaders, cards and results',
                      }[c]
                    }
                  </span>
                  <ArrowRight />
                </CommandItem>
              ))}
          </CommandGroup>
        )}
        {q &&
          groups.map(group => (
            <CommandGroup
              key={group.kind}
              heading={group.kind === 'players' ? 'Melee nicknames' : titles[group.kind]}
            >
              {group.kind === 'cards' ? (
                <CardResults cards={group.items} onSelect={select} />
              ) : (
                group.items.map(hit => (
                  <CommandItem
                    key={hitKey(hit)}
                    value={hitKey(hit)}
                    onSelect={() => select(hit)}
                    className="group/deck-row cursor-pointer items-center gap-3 rounded-xl p-2.5 data-[selected=true]:bg-[var(--workspace-soft)]"
                  >
                    <SearchRow hit={hit} />
                  </CommandItem>
                ))
              )}
              <CommandItem
                value={`more-${group.kind}`}
                onSelect={() => more(group.kind)}
                className="cursor-pointer justify-end gap-1 rounded-xl px-3 py-2 text-xs font-semibold text-[color:var(--workspace-accent)]"
              >
                See all {group.kind === 'profiles' ? 'SWUBase profiles' : group.kind}
                <ArrowRight className="size-3!" />
              </CommandItem>
            </CommandGroup>
          ))}
        {deckSuggestions.length > 0 && (
          <CommandGroup heading="Search deck contents">
            {deckSuggestions.slice(0, 3).map(card => (
              <CommandItem
                key={card.id}
                value={`contains-${card.id}`}
                className="cursor-pointer rounded-xl p-2.5 data-[selected=true]:bg-[var(--workspace-soft)]"
                onSelect={() => {
                  rememberSearch(historyKey, 'decks', q);
                  close();
                  void navigate({
                    to: '/search',
                    search: { scope: 'decks', cards: [{ id: card.id }] },
                  });
                }}
              >
                <DeckSuggestion card={card} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {q && (
          <CommandItem
            value="full-results"
            onSelect={() => more(category)}
            className="mt-2 cursor-pointer items-center rounded-xl p-3 font-medium text-[color:var(--workspace-accent)]"
          >
            <span className="truncate">
              {category === 'decks' ? 'Search deck titles' : 'View all results'} for “{q}”
            </span>
            <ArrowRight className="ml-auto" />
          </CommandItem>
        )}
      </CommandList>
      {pending && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          Searching…
        </div>
      )}
      {(showError || cardError) && (
        <div role="alert" className="p-4 text-sm">
          Some results couldn’t load.
          <Button
            variant="link"
            onClick={() => {
              if (showError) void results.refetch();
              if (cardError) void retryCards();
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {q && !pending && !showError && !cardError && !groups.length && !deckSuggestions.length && (
        <div role="status" className="px-4 py-10 text-center text-sm text-muted-foreground">
          {q.length < 2 && category !== 'cards'
            ? 'Type at least two characters to search beyond cards.'
            : 'No matches. Try another spelling or a shorter name.'}
        </div>
      )}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t p-3">
        <Button variant="ghost" size="sm" onClick={() => more(category)}>
          <SlidersHorizontal />
          Advanced search
        </Button>
        <span className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
          ↑ ↓ Navigate <CornerDownLeft className="ml-2 size-3.5" /> Open
        </span>
        <Button className="sm:hidden" size="sm" onClick={() => more(category)}>
          See all <ArrowRight />
        </Button>
      </div>
    </Command>
  );
}
