import { cn } from '@/lib/utils.ts';
import {
  getCardGroupBatches,
  type CardGroupPriceFinish,
} from '../../../../../../shared/lib/cardGroupBatches.ts';
import BatchPriceHistory from './BatchPriceHistory.tsx';
import { useEffect, useMemo } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Helmet } from 'react-helmet-async';
import { ArrowLeft } from 'lucide-react';
import { useCardList } from '@/api/lists/useCardList.ts';
import { useCardGroup } from '@/api/card-groups/useCardGroup.ts';
import { Button } from '@/components/ui/button.tsx';
import {
  indexCardPrintings,
  resolveCardGroupPrintings,
} from '../../../../../../shared/lib/cardGroupPrintings.ts';
import VariantGallery from './VariantGallery.tsx';
import CardGalleryDisplaySettings from './CardGalleryDisplaySettings.tsx';
import CardGalleryListSelect from './CardGalleryListSelect.tsx';
import { useCardGalleryList } from './useCardGalleryList.ts';

export default function CardGroupGallery({
  groupId,
  finish,
}: {
  groupId: string;
  finish: CardGroupPriceFinish;
}) {
  const list = useCardGalleryList();
  const group = useCardGroup(groupId);
  const catalog = useCardList();
  const navigate = useNavigate();
  const printingIndex = useMemo(
    () => indexCardPrintings(catalog.data?.cards ?? {}),
    [catalog.data],
  );
  const batches = useMemo(
    () => (group.data ? getCardGroupBatches(group.data, printingIndex) : []),
    [group.data, printingIndex],
  );
  const batch = batches.find(value => value.finish === finish) ?? batches[0];
  useEffect(() => {
    if (!catalog.data || !batch || batch.finish === finish) return;
    void navigate({
      to: '/cards/groups/$groupId',
      params: { groupId },
      replace: true,
      search: previous => ({ ...previous, cgFinish: batch.finish }),
    });
  }, [batch, catalog.data, finish, groupId, navigate]);
  const printings = useMemo(
    () => resolveCardGroupPrintings(printingIndex, group.data?.variantIds ?? []),
    [printingIndex, group.data],
  );
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-2 sm:p-6">
      <Helmet title={`${group.data?.title ?? 'Card group'} | SWUBase`} />
      <Link
        to="/cards/search"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Card home
      </Link>
      {group.isPending || catalog.isPending ? (
        <p role="status">Loading card group…</p>
      ) : group.isError || catalog.isError ? (
        <div role="alert" className="space-y-3 rounded-xl border p-6">
          <p>{group.error?.message ?? 'Unable to load card data.'}</p>
          <Button
            variant="outline"
            onClick={() => {
              void group.refetch();
              void catalog.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      ) : (
        group.data && (
          <>
            <header className="max-w-3xl space-y-3">
              <h1 className="break-words text-3xl font-bold sm:text-4xl">{group.data.title}</h1>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">
                {group.data.description}
              </p>
            </header>
            {printings.length < group.data.variantIds.length && (
              <p role="status" className="text-sm text-muted-foreground">
                Some versions in this group are no longer available in the catalog.
              </p>
            )}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <CardGalleryListSelect list={list} />
              <CardGalleryDisplaySettings />
            </div>
            <nav aria-label="Batch price finish" className="flex flex-wrap items-center gap-2">
              <span className="mr-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Batch price finish
              </span>
              {batches.map(({ finish: value }) => (
                <Link
                  key={value}
                  to="/cards/groups/$groupId"
                  params={{ groupId }}
                  search={previous => ({ ...previous, cgFinish: value })}
                  aria-current={batch?.finish === value ? 'page' : undefined}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-sm transition-colors hover:bg-accent',
                    batch?.finish === value && 'border-primary/50 bg-primary/10 font-medium',
                  )}
                >
                  {value === 'foil' ? 'Foil' : 'Non-foil'}
                </Link>
              ))}
            </nav>
            <VariantGallery
              key={batch?.id}
              printings={printings}
              listEditor={list.editor}
              featuredContent={
                batch
                  ? (expanded, onExpandedChange) => (
                      <BatchPriceHistory
                        batch={batch}
                        expanded={expanded}
                        onExpandedChange={onExpandedChange}
                      />
                    )
                  : undefined
              }
            />
          </>
        )
      )}
    </div>
  );
}
