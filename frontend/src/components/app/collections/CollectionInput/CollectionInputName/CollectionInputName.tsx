import {
  Command,
  CommandList,
  CommandEmpty,
  CommandInput,
  CommandItem,
} from '@/components/ui/command.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import {
  useCollectionInputNameStore,
  useCollectionInputNameStoreActions,
} from '@/components/app/collections/CollectionInput/CollectionInputName/useCollectionInputNameStore.tsx';
import { Button } from '@/components/ui/button.tsx';
import * as React from 'react';
import CardImage from '@/components/app/global/CardImage.tsx';
import AmountInput from '@/components/app/collections/CollectionInput/components/AmountInput.tsx';
import FoilSwitch from '@/components/app/collections/CollectionInput/components/FoilSwitch.tsx';
import { cn } from '@/lib/utils.ts';
import CardLanguageSelect from '@/components/app/global/CardLanguageSelect.tsx';
import CardConditionSelect from '@/components/app/global/CardConditionSelect.tsx';
import NoteInput from '@/components/app/collections/CollectionInput/components/NoteInput.tsx';
import CollectionInputNameInsertingDefaults from '@/components/app/collections/CollectionInput/CollectionInputName/CollectionInputNameInsertingDefaults.tsx';
import { useRef } from 'react';
import { usePostCollectionCard } from '@/api/collections/usePostCollectionCard.ts';
import { cardConditionArray } from '../../../../../../../types/iterableEnumInfo.ts';
import CostIcon from '@/components/app/global/icons/CostIcon.tsx';
import AspectIcon from '@/components/app/global/icons/AspectIcon.tsx';
import RarityIcon from '@/components/app/global/icons/RarityIcon.tsx';
import CollectionDuplicates from '@/components/app/collections/CollectionInput/CollectionDuplicates/CollectionDuplicates.tsx';
import { useCollectionInfo } from '@/components/app/collections/CollectionContents/CollectionSettings/useCollectionLayoutStore.ts';
import { getCollectionNameOptions } from '../collectionInputLib.ts';

// https://github.com/pacocoursey/cmdk/discussions/221#discussioncomment-11247291

interface CollectionInputNameProps {
  collectionId: string;
}

const CollectionInputName: React.FC<CollectionInputNameProps> = ({ collectionId }) => {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const mutation = usePostCollectionCard(collectionId);
  const { cardListString } = useCollectionInfo(collectionId);

  const {
    open,
    search,
    selectedVariantId,
    selectedCardId,
    variantOptions,
    isFetching,
    cardList,
    defaultVariantName,
    defaultAmount,
    card: { card, variant },
    amount,
    note,
    foil,
    language,
    condition,
    setSelectedVariant,
  } = useCollectionInputNameStore();

  const [pageCount, setPageCount] = React.useState(1);
  const { options, hasMore } = React.useMemo(
    () => getCollectionNameOptions(cardList, search, pageCount),
    [cardList, search, pageCount],
  );

  const {
    setOpen,
    setSearch,
    setSelectedCardId,
    setLanguage,
    setCondition,
    setAmount,
    setNote,
    setFoil,
    resetStateWithDefaults,
  } = useCollectionInputNameStoreActions();

  const submitHandler = async () => {
    try {
      if (selectedCardId && selectedVariantId && amount) {
        await mutation.mutateAsync({
          cardId: selectedCardId,
          variantId: selectedVariantId,
          foil,
          condition: cardConditionArray.find(c => c.condition === condition)?.numericValue ?? 1,
          language,
          amount,
          note,
        });
        resetStateWithDefaults();
        searchInputRef.current?.focus();
      }
    } catch (error) {
      console.error(error);
    }
  };

  const canSubmit = !!selectedCardId && !!selectedVariantId && amount !== undefined && amount > 0;

  return (
    <div className="flex flex-col gap-2">
      <CollectionInputNameInsertingDefaults />
      <Popover open={open}>
        <Command className="border w-full" shouldFilter={false}>
          <PopoverTrigger asChild>
            {isFetching ? (
              <Skeleton className="h-11 w-full" />
            ) : (
              <CommandInput
                placeholder="Card name..."
                value={search}
                onValueChange={v => {
                  setPageCount(1);
                  setSearch(v);
                  setSelectedCardId(undefined);
                  setSelectedVariant(undefined);
                }}
                onKeyDown={e => setOpen(e.key !== 'Escape')}
                onMouseDown={() => {
                  setOpen(true);
                }}
                onFocus={() => {
                  setOpen(true);
                }}
                ref={searchInputRef}
              />
            )}
          </PopoverTrigger>
          <PopoverContent
            className="w-[350px] -ml-6 p-0"
            onOpenAutoFocus={e => e.preventDefault()}
            onInteractOutside={e => {
              if (e.target instanceof Element && e.target.hasAttribute('cmdk-input')) {
                e.preventDefault();
              } else {
                setOpen(false);
              }
            }}
          >
            <CommandList
              key={selectedCardId ?? search}
              onScroll={event => {
                if (selectedCardId || !hasMore) return;
                const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                // Load the next page when the last card comes into view.
                if (scrollHeight - scrollTop <= clientHeight + 120) setPageCount(pageCount + 1);
              }}
            >
              <CommandEmpty>No results found.</CommandEmpty>
              {!selectedCardId &&
                options.map(i => {
                  const card = cardList?.cards[i.cardId];
                  return (
                    <CommandItem
                      key={i.cardId}
                      onSelect={() => {
                        setPageCount(1);
                        setSelectedCardId(i.cardId);
                        setSearch(card?.name ?? '');
                        if (defaultVariantName !== 'empty') {
                          setOpen(false);
                          if (defaultAmount) {
                            addButtonRef.current?.focus();
                          } else {
                            amountInputRef.current?.focus();
                          }
                        }
                      }}
                    >
                      <CardImage
                        size="w75"
                        card={card}
                        cardVariantId={i.defaultVariant}
                        backSideButton={false}
                      />
                      <div className="flex flex-col gap-2 w-full">
                        <span className="font-medium">{card?.name}</span>
                        <div className="flex gap-2 w-full justify-between">
                          <span>{card?.type}</span>
                          <div className="flex gap-2">
                            {card?.cost !== null ? (
                              <CostIcon cost={card?.cost ?? 0} size="medium" />
                            ) : null}
                            {card?.aspects.map((a, i) => (
                              <AspectIcon key={`${a}${i}`} aspect={a} size="medium" />
                            ))}
                            {card?.rarity ? <RarityIcon rarity={card.rarity} size="small" /> : null}
                          </div>
                        </div>
                      </div>
                    </CommandItem>
                  );
                })}
              {selectedCardId &&
                variantOptions?.map(vo => {
                  return (
                    <CommandItem
                      key={vo.variantId}
                      onSelect={() => {
                        setSelectedVariant(vo.variantId);
                        setOpen(false);
                        if (defaultAmount) {
                          addButtonRef.current?.focus();
                        } else {
                          amountInputRef.current?.focus();
                        }
                      }}
                    >
                      <CardImage
                        size="w75"
                        card={card}
                        cardVariantId={vo.variantId}
                        backSideButton={false}
                      />
                      <span>{vo.variantName}</span>
                    </CommandItem>
                  );
                })}
            </CommandList>
          </PopoverContent>
        </Command>
      </Popover>
      <div className="flex flex-col gap-2">
        {variant && (
          <div className="flex gap-2 justify-between">
            <div>
              <span>Variant:</span> <span className="font-bold">{variant?.variantName}</span>
            </div>
            <div>
              <span>Set:</span> <span className="font-bold">{variant?.set.toUpperCase()}</span>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4">
        <div className="h-[279px] w-[200px] min-h-[279px] min-w-[200px] flex items-center justify-center">
          <CardImage card={card} cardVariantId={variant?.variantId} foil={foil} />
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <CardLanguageSelect
              value={language}
              onChange={setLanguage}
              showFullName={false}
              emptyOption={false}
            />
            <CardConditionSelect
              value={condition}
              onChange={setCondition}
              showFullName={false}
              emptyOption={false}
            />
          </div>
          <FoilSwitch value={foil} onChange={setFoil} />
          <NoteInput value={note} onChange={setNote} />
          <AmountInput value={amount} onChange={setAmount} ref={amountInputRef} />
        </div>
      </div>

      <Button
        ref={addButtonRef}
        className={cn('w-full focus:border-2 focus:border-black', {
          'opacity-50': !canSubmit, //because disabled button can't be focused ans we want to focus it right after card selection if we have default variant selection
        })}
        disabled={mutation.isPending}
        onClick={canSubmit ? submitHandler : undefined}
      >
        {mutation.isPending ? '...' : `Add to ${cardListString?.toLowerCase()}`}
      </Button>
      <CollectionDuplicates
        collectionId={collectionId}
        selectedCardId={selectedCardId}
        selectedVariantId={selectedVariantId}
        foil={foil}
        condition={condition}
        language={language}
      />
    </div>
  );
};

export default CollectionInputName;
