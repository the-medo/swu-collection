import { useCardList } from '@/api/lists/useCardList.ts';
import AspectIcon from '@/components/app/global/icons/AspectIcon.tsx';
import type { ReactNode } from 'react';
import { Check, Eye, Star } from 'lucide-react';
import { usePostDeckFavorite } from '@/api/decks/usePostDeckFavorite.ts';
import { LeaderBaseArtwork } from '@/components/app/global/LeaderBaseArtwork.tsx';
import DeckPreviewDialog from '@/components/app/decks/DeckPreviewDialog.tsx';
import { Button } from '@/components/ui/button.tsx';
import { cn } from '@/lib/utils.ts';

export type DeckPickerChoice = {
  id: string;
  name: string;
  leaderId?: string | null;
  baseId?: string | null;
  author?: string;
  isFavorite?: boolean;
};

function FavoriteButton({ deck, disabled }: { deck: DeckPickerChoice; disabled?: boolean }) {
  const favorite = usePostDeckFavorite(deck.id);
  return (
    <Button
      type="button"
      variant="ghost"
      size="iconSmall"
      disabled={disabled || favorite.isPending}
      className="text-muted-foreground"
      aria-label={`${deck.isFavorite ? 'Unfavorite' : 'Favorite'} ${deck.name || 'Untitled deck'}`}
      onClick={() => favorite.mutate({ isFavorite: !deck.isFavorite })}
    >
      <Star size={15} className={deck.isFavorite ? 'fill-amber-400 text-amber-500' : undefined} />
    </Button>
  );
}

function CardIdentities({ deck }: { deck: DeckPickerChoice }) {
  const { data } = useCardList();
  const leader = data?.cards[deck.leaderId ?? ''];
  const base = data?.cards[deck.baseId ?? ''];
  const aspects = [...(leader?.aspects ?? []), ...(base?.aspects ?? [])];
  const description = [leader?.title, base?.title].filter(Boolean).join(' · ');
  return (
    <>
      <span className="block truncate text-xs text-muted-foreground" title={description}>
        {description || deck.author || 'No leader or base'}
      </span>
      <span className="mt-2 flex min-h-4 items-center gap-1">
        {aspects.map((a, i) => (
          <AspectIcon aspect={a} key={i} size="xSmall" />
        ))}
        <span className="ml-auto truncate text-[10px] text-muted-foreground">{deck.author}</span>
      </span>
    </>
  );
}

export function DeckPickerRow({
  deck,
  artwork,
  showFavorite,
  selected,
  disabled,
  onSelect,
}: {
  deck: DeckPickerChoice;
  artwork?: ReactNode;
  showFavorite?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onSelect: (id: string) => void;
}) {
  const name = deck.name || 'Untitled deck';
  return (
    <div
      className={cn(
        'relative min-w-0 rounded-lg border bg-card transition-colors hover:border-primary/40',
        selected && 'border-primary/60 bg-primary/5',
      )}
    >
      <button
        type="button"
        aria-label={`Select deck: ${name}`}
        aria-pressed={!!selected}
        disabled={disabled}
        onClick={() => onSelect(deck.id)}
        className={cn(
          'flex min-h-14 w-full min-w-0 items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50',
          artwork ? 'flex-col px-2 pt-6 pb-3 text-left sm:px-3' : 'py-1 pl-2 pr-18 text-left',
          !artwork && showFavorite && 'pr-26',
        )}
      >
        {artwork ? (
          <span className="grid w-full place-items-center h-16 sm:h-20">{artwork}</span>
        ) : (
          <LeaderBaseArtwork leaderId={deck.leaderId} baseKey={deck.baseId} size="compact" />
        )}
        <span className="min-w-0 w-full flex-1">
          <strong className="block truncate text-[13px] font-semibold" title={name}>
            {name}
          </strong>
          {artwork ? (
            <CardIdentities deck={deck} />
          ) : (
            deck.author && (
              <span className="block truncate text-[11px] text-muted-foreground">
                {deck.author}
              </span>
            )
          )}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            'absolute grid size-4 place-items-center rounded-full border',
            artwork ? 'top-2 left-2' : 'right-3',
            selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-muted-foreground/30',
          )}
        >
          {selected && <Check className="size-3" />}
        </span>
      </button>
      <div
        className={cn(
          'absolute flex',
          artwork ? 'top-0 right-0' : 'right-8 top-1/2 -translate-y-1/2',
        )}
      >
        <DeckPreviewDialog
          deckId={deck.id}
          compact={false}
          trigger={
            <Button
              type="button"
              variant="ghost"
              size="iconSmall"
              className="text-muted-foreground"
              aria-label={`View decklist: ${name}`}
              title="View decklist"
            >
              <Eye size={15} />
            </Button>
          }
        />
        {showFavorite && <FavoriteButton deck={deck} disabled={disabled} />}
      </div>
    </div>
  );
}
