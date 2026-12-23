import { useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command.tsx';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover.tsx';
import { useCardList } from '@/api/lists/useCardList.ts';
import { getCardImageUrl } from '@/components/app/global/cardImageLib.ts';
import type { CardHit } from './results.ts';

export function DeckSuggestion({ card }: { card: CardHit }) {
  const { data } = useCardList();
  const src = getCardImageUrl(data?.cards[card.id]?.variants[card.variant]?.image.front);
  return (
    <>
      {src && <img alt="" src={src} className="h-10 w-9 shrink-0 rounded-sm object-contain" />}
      <span className="min-w-0 text-left text-sm">
        Decks containing <strong className="font-semibold">{card.name}</strong>
      </span>
    </>
  );
}

type Props = {
  query: string;
  onChange: (q: string) => void;
  cards: CardHit[];
  onSelect: (id: string) => void;
};

export function DeckQuery({ query, onChange, cards, onSelect }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const open = active && cards.length > 0;
  return (
    <Popover open={open} onOpenChange={setActive}>
      <Command
        label="Search query"
        shouldFilter={false}
        className="h-10 min-w-0 flex-1 bg-transparent [&_[cmdk-input-wrapper]]:h-10 [&_[cmdk-input-wrapper]]:pl-2 [&_[cmdk-input-wrapper]_svg]:size-5"
        onKeyDownCapture={e => {
          // A closed command must leave Enter to the surrounding search form.
          if (!open && e.key === 'Enter') e.stopPropagation();
        }}
      >
        <PopoverAnchor asChild>
          <div>
            <CommandInput
              asChild
              ref={input}
              placeholder="Deck title or card"
              maxLength={100}
              className="h-10 min-w-0 px-1 text-base focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
              value={query}
              onValueChange={text => {
                onChange(text);
                setActive(true);
              }}
              onFocus={() => setActive(true)}
              onPointerDown={() => setActive(true)}
              onKeyDown={e => {
                if (e.key === 'Escape' || e.key === 'Tab') setActive(false);
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setActive(true);
              }}
            >
              <input type="search" aria-expanded={open} />
            </CommandInput>
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          collisionPadding={20}
          className="w-[min(26rem,calc(100vw-2.5rem))] rounded-xl p-1.5"
          onOpenAutoFocus={e => e.preventDefault()}
          onCloseAutoFocus={e => e.preventDefault()}
          onInteractOutside={e => {
            if (e.target === input.current) e.preventDefault();
          }}
        >
          <CommandList>
            <CommandItem
              value="titles"
              className="cursor-pointer rounded-lg py-3"
              onSelect={() => {
                setActive(false);
                input.current?.form?.requestSubmit();
              }}
            >
              <Search />
              <span className="truncate">Search deck titles for “{query.trim()}”</span>
            </CommandItem>
            {cards.map(card => (
              <CommandItem
                key={card.id}
                value={card.id}
                className="cursor-pointer rounded-lg"
                onSelect={() => {
                  setActive(false);
                  onSelect(card.id);
                }}
              >
                <DeckSuggestion card={card} />
              </CommandItem>
            ))}
          </CommandList>
        </PopoverContent>
      </Command>
    </Popover>
  );
}
