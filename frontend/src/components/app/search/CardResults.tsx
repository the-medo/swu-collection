import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useCardList } from '@/api/lists/useCardList.ts';
import { getCardDetailDialogSearch } from '@/components/app/cards/CardDetail/cardDetailSearchParams.ts';
import { getCardImageUrl } from '@/components/app/global/cardImageLib.ts';
import { CommandItem } from '@/components/ui/command.tsx';
import { cn } from '@/lib/utils.ts';
import { hitKey, type CardHit } from './results.ts';

function CardFace({ src, name }: { src?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span className="grid size-full place-items-center rounded-lg border bg-muted p-3 text-center text-sm font-medium">
        {name}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-full rounded-lg object-contain shadow-sm"
    />
  );
}

export function CardResults({
  cards,
  onSelect,
}: {
  cards: CardHit[];
  onSelect?: (card: CardHit) => void;
}) {
  const { data } = useCardList();

  return (
    <div className="flex flex-wrap items-center gap-2.5 px-1.5 py-3 sm:gap-3 sm:px-2">
      {cards.map(hit => {
        const card = data?.cards[hit.id];
        const variant = card?.variants[hit.variant];
        const horizontal = card?.front.horizontal || variant?.front?.horizontal;
        // A landscape card takes roughly the width of two upright cards at the same height.
        const className = cn(
          'min-w-0 cursor-pointer rounded-lg p-0 ring-[var(--workspace-accent)] ring-offset-2 ring-offset-card outline-hidden hover:ring-2 focus-visible:ring-2 data-[selected=true]:ring-2',
          horizontal
            ? 'aspect-[418/300] max-w-[27.25rem] grow-[1.94] basis-[min(17.5rem,100%)]'
            : 'aspect-[300/418] max-w-56 grow basis-[min(9rem,45%)]',
        );
        const face = (
          <CardFace
            key={hit.variant}
            src={getCardImageUrl(variant?.image?.front)}
            name={hit.name}
          />
        );
        return onSelect ? (
          <CommandItem
            key={hit.id}
            value={hitKey(hit)}
            title={hit.name}
            aria-label={hit.name}
            className={className}
            onSelect={() => onSelect(hit)}
          >
            {face}
          </CommandItem>
        ) : (
          <Link
            key={hit.id}
            to="."
            resetScroll={false}
            search={previous => getCardDetailDialogSearch(previous, hit.id)}
            title={hit.name}
            className={className}
          >
            {face}
          </Link>
        );
      })}
    </div>
  );
}
