import { useState } from 'react';
import { ChevronRight, Layers, Search } from 'lucide-react';
import { useGetDecks } from '@/api/decks/useGetDecks';
import { useGetCardPools } from '@/api/card-pools/useGetCardPools';
import { useCardList } from '@/api/lists/useCardList';
import { getCardImageUrl } from '@/components/app/global/cardImageLib';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDate } from '@/lib/locale';
import { selectDefaultVariant } from '../../../../../server/lib/cards/selectDefaultVariant.ts';

type PickerProps = { userId: string; select: (id: string) => void };
type Item = { id: string; name: string; leader?: string | null; detail: string; updatedAt: string };
type ListState = Pick<
  ReturnType<typeof useGetDecks>,
  'isPending' | 'isFetching' | 'isError' | 'hasNextPage'
> & {
  refetch: () => void;
  fetchNextPage: () => void;
};

function SourceList({
  items,
  label,
  query,
  select,
}: {
  items: Item[];
  label: string;
  query: ListState;
  select: PickerProps['select'];
}) {
  const [filter, setFilter] = useState('');
  const { data } = useCardList();
  const matches = items.filter(item =>
    (item.name + ' ' + item.detail).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <div className="min-w-0 space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
        <Input
          className="h-10 rounded-xl pl-9"
          type="search"
          aria-label={'Filter your ' + label}
          placeholder={'Filter your ' + label}
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
      </div>
      <div className="max-h-[min(52dvh,410px)] space-y-1 overflow-y-auto overscroll-contain">
        {matches.map(item => {
          const leader = item.leader && data?.cards[item.leader];
          const image =
            leader &&
            getCardImageUrl(leader.variants[selectDefaultVariant(leader) ?? '']?.image.front);
          return (
            <button
              type="button"
              key={item.id}
              className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-accent focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => select(item.id)}
            >
              {image ? (
                <img alt="" className="w-14 rounded" loading="lazy" src={image} />
              ) : (
                <span className="grid h-10 w-14 place-items-center rounded bg-muted text-muted-foreground">
                  <Layers className="size-5" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {item.detail} · {formatDate(item.updatedAt)}
                </span>
              </span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </button>
          );
        })}
        {query.isPending ? (
          <div role="status">Loading {label}…</div>
        ) : query.isError ? (
          <div role="alert">
            Could not load {label}.{' '}
            <Button variant="link" onClick={() => query.refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            {!matches.length && (
              <div className="py-6 text-center text-sm text-muted-foreground">
                {items.length
                  ? 'No matches in the loaded ' + label + '.'
                  : 'You have no ' + label + ' yet.'}
              </div>
            )}
            {query.hasNextPage && (
              <Button
                variant="ghost"
                className="w-full"
                disabled={query.isFetching}
                onClick={() => query.fetchNextPage()}
              >
                Load more {label}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function DeckPicker({ userId, select }: PickerProps) {
  const query = useGetDecks({ userId }, { sessionScoped: true, staleTime: 0 });
  const { data } = useCardList();
  const items =
    query.data?.pages.flatMap(page =>
      page.data.map(({ deck }) => ({
        id: deck.id,
        name: deck.name || 'Untitled deck',
        leader: deck.leaderCardId1,
        updatedAt: deck.updatedAt,
        detail:
          [deck.leaderCardId1, deck.leaderCardId2, deck.baseCardId]
            .map(id => id && data?.cards[id]?.title)
            .filter(Boolean)
            .join(' · ') || (deck.cardPoolId ? 'Limited deck' : 'Deck'),
      })),
    ) ?? [];
  return <SourceList items={items} label="decks" query={query} select={select} />;
}

export function PoolPicker({ userId, select }: PickerProps) {
  const query = useGetCardPools({ userId });
  const items =
    query.data?.pages.flatMap(page =>
      page.data.map(pool => ({
        id: pool.id,
        name: pool.name || 'Card pool',
        leader: pool.leaders?.split(',')[0],
        updatedAt: pool.updatedAt,
        detail: [pool.set?.toUpperCase(), pool.type].filter(Boolean).join(' · ') || 'Card pool',
      })),
    ) ?? [];
  return <SourceList items={items} label="card pools" query={query} select={select} />;
}
