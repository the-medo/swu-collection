import { useState } from 'react';
import { deckCardsPatch } from './results.ts';
import { X } from 'lucide-react';
import { useCardList } from '@/api/lists/useCardList.ts';
import { Button } from '@/components/ui/button.tsx';
import LeaderSelector from '@/components/app/global/LeaderSelector/LeaderSelector.tsx';
import BaseSelector from '@/components/app/global/BaseSelector/BaseSelector.tsx';
import CardSearchCommand from '@/components/app/global/CardSearchCommand/CardSearchCommand.tsx';
import CardImage from '@/components/app/global/CardImage.tsx';
import { selectDefaultVariant } from '../../../../../server/lib/cards/selectDefaultVariant.ts';
import {
  getDeckCardFilters,
  maxCardFilters,
  type DeckCardFilter,
  type SearchParams,
} from '../../../../../shared/types/search.ts';

type Props = {
  value: SearchParams;
  change: (patch: SearchParams) => void;
};

export function DeckCardFilters({ value, change }: Props) {
  const { data } = useCardList();
  const filters = getDeckCardFilters(value);
  const [duplicate, setDuplicate] = useState<DeckCardFilter>();
  function update(cards: DeckCardFilter[]) {
    setDuplicate(undefined);
    change(deckCardsPatch(cards));
  }
  function section(exclude: boolean) {
    const title = exclude ? 'Exclude' : 'Must include';
    const action = exclude ? 'excluded' : 'required';
    const selected = filters.filter(f => Boolean(f.exclude) === exclude);
    const add = (id: string) => {
      const existing = selected.find(f => f.id === id);
      if (existing) {
        setDuplicate(existing);
        return;
      }
      update([...filters, exclude ? { id, exclude: true } : { id }]);
    };
    return (
      <section aria-label={title} className="grid min-w-0 grid-cols-1 gap-2">
        <span className="font-semibold">{title}</span>
        <CardSearchCommand
          id={`deck-search-${action}`}
          label={`Add ${action} card`}
          disabled={filters.length >= maxCardFilters}
          onSelectCard={add}
        />
        {duplicate &&
          Boolean(duplicate.exclude) === exclude &&
          selected.some(f => f.id === duplicate.id) && (
            <span role="status" className="text-muted-foreground">
              That card is already on this list.
            </span>
          )}
        {selected.map(rule => {
          const card = data?.cards[rule.id];
          const name = card?.name ?? rule.id;
          const invalidCopies =
            rule.copies !== undefined &&
            (!Number.isInteger(rule.copies) || rule.copies < 1 || rule.copies > 100);
          const edit = (patch: Partial<DeckCardFilter>) =>
            update(filters.map(f => (f === rule ? { ...f, ...patch } : f)));
          return (
            <div key={rule.id} className="grid min-w-0 gap-2 rounded-lg border bg-muted/30 p-2">
              <div className="flex items-start gap-2">
                {card && (
                  <CardImage
                    size="w50"
                    card={card}
                    cardVariantId={selectDefaultVariant(card)}
                    backSideButton={false}
                  />
                )}
                <span className="min-w-0 flex-1 self-center break-words leading-snug">{name}</span>
                <Button
                  type="button"
                  size="iconSmall"
                  variant="ghost"
                  aria-label={`Remove ${action} card ${name}`}
                  onClick={() => update(filters.filter(f => f !== rule))}
                >
                  <X />
                </Button>
              </div>
              <div className="flex items-end gap-2">
                <label className="flex-1">
                  Look in
                  <select
                    className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-1 text-xs"
                    aria-label={`Board for ${action} card ${name}`}
                    value={rule.board ?? ''}
                    onChange={e => {
                      const board = e.target.value;
                      edit({ board: board === 'main' || board === 'side' ? board : undefined });
                    }}
                  >
                    <option value="">Main + side</option>
                    <option value="main">Main deck</option>
                    <option value="side">Sideboard</option>
                  </select>
                </label>
                <label className="w-20">
                  {exclude ? 'Max. copies' : 'Min. copies'}
                  <input
                    type="number"
                    min={exclude ? 0 : 1}
                    max={exclude ? 99 : 100}
                    placeholder={exclude ? '0' : '1'}
                    aria-label={`${exclude ? 'Maximum' : 'Minimum'} copies of ${name}`}
                    aria-invalid={invalidCopies}
                    className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm"
                    value={rule.copies === undefined ? '' : rule.copies - (exclude ? 1 : 0)}
                    onChange={e =>
                      edit({
                        copies:
                          e.target.value === ''
                            ? undefined
                            : e.target.valueAsNumber + (exclude ? 1 : 0),
                      })
                    }
                  />
                </label>
              </div>
              {invalidCopies && (
                <span role="alert" className="text-destructive">
                  Enter a whole number from {exclude ? '0 to 99' : '1 to 100'} for {name}.
                </span>
              )}
            </div>
          );
        })}
      </section>
    );
  }
  return (
    <>
      <div className="flex flex-wrap justify-evenly gap-2">
        <LeaderSelector
          trigger={null}
          size="w100"
          leaderCardId={value.leader}
          onLeaderSelected={leader => change({ leader })}
        />
        <BaseSelector
          trigger={null}
          size="w100"
          baseCardId={value.base}
          onBaseSelected={base => change({ base })}
        />
      </div>
      {section(false)}
      {section(true)}
      {filters.length >= maxCardFilters && (
        <span role="status">You can filter by up to {maxCardFilters} cards.</span>
      )}
    </>
  );
}
