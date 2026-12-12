import { MessageSquareText } from 'lucide-react';
import { useCardList, type CardListResponse } from '@/api/lists/useCardList.ts';
import { cn } from '@/lib/utils.ts';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx';
import { formatDataById } from '../../../../../../types/Format.ts';
import type { VersionDiff, VersionMetadata } from '../../../../../../types/DeckVersion.ts';
import DeckCardHoverImage from '../DeckContents/DeckCards/DeckLayout/DeckCardHoverImage.tsx';

const labels: Record<keyof VersionMetadata, string> = {
  name: 'Name',
  description: 'Description',
  format: 'Format',
  leaderCardId1: 'Leader',
  leaderCardId2: 'Second leader',
  baseCardId: 'Base',
};

type CardChange = VersionDiff['cards'][number];

function CardName({ cardId, cards }: { cardId: string; cards?: CardListResponse['cards'] }) {
  const card = cards?.[cardId];
  const name = card?.name ?? cardId;
  return (
    <DeckCardHoverImage card={card} active={!!card} size="h350">
      <span
        tabIndex={card ? 0 : undefined}
        className="block min-w-0 truncate rounded-sm hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
        title={name}
      >
        {name}
      </span>
    </DeckCardHoverImage>
  );
}

function BoardChange({ change }: { change?: CardChange }) {
  if (!change)
    return (
      <span aria-hidden className="text-center text-muted-foreground/60">
        –
      </span>
    );
  const { before, after, board } = change;
  const from = before?.quantity ?? 0;
  const to = after?.quantity ?? 0;
  const noteChanged = (before?.note ?? '') !== (after?.note ?? '');
  const label = board === 1 ? 'Main deck' : 'Sideboard';
  return (
    <span className="flex items-center justify-end gap-1">
      {noteChanged && (
        <Popover hover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-sm p-0.5 text-muted-foreground hover:text-primary"
              aria-label={label + ' card note change'}
            >
              <MessageSquareText className="size-3.5" />
              {from === to && 'Note'}
            </button>
          </PopoverTrigger>
          <PopoverContent
            aria-label={label + ' card note change'}
            onOpenAutoFocus={e => e.preventDefault()}
            onCloseAutoFocus={e => e.preventDefault()}
            className="max-w-[calc(100vw-2rem)] space-y-1 p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            <strong>{label} card note</strong>
            {before?.note && <del className="block text-muted-foreground">{before.note}</del>}
            {after?.note && <p>{after.note}</p>}
          </PopoverContent>
        </Popover>
      )}
      {from !== to && (
        <span
          className={cn(
            'shrink-0 rounded px-1.5 font-semibold whitespace-nowrap tabular-nums',
            to > from
              ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-500/10 text-red-800 dark:text-red-300',
          )}
        >
          <span className="sr-only">{label} quantity </span>
          {from} → {to}
        </span>
      )}
    </span>
  );
}

export default function VersionChanges({ diff }: { diff: VersionDiff }) {
  const { data: catalog } = useCardList();
  function display(field: keyof VersionMetadata, value: string | number | null) {
    if (typeof value === 'number') return formatDataById[value]?.name ?? value;
    if (!value) return 'None';
    if (field === 'name' || field === 'description') return value;
    return <CardName cardId={value} cards={catalog?.cards} />;
  }

  // Group by logical card so moves between boards stay on a single line.
  const rows = new Map<string, Map<number, CardChange>>();
  for (const change of diff.cards) {
    const boards = rows.get(change.cardId) ?? new Map<number, CardChange>();
    boards.set(change.board, change);
    rows.set(change.cardId, boards);
  }
  const main = diff.cards.some(c => c.board === 1);
  const side = diff.cards.some(c => c.board === 2);
  return (
    <div className="mt-1.5 space-y-2 rounded-lg border bg-muted/25 px-2.5 py-2 text-xs leading-5! [overflow-wrap:anywhere]">
      {diff.metadata.map(({ field, before, after }) => (
        <div key={field} className="min-w-0">
          <strong>{labels[field]}</strong>
          <del className="block whitespace-pre-wrap text-muted-foreground">
            {display(field, before)}
          </del>
          <div className="whitespace-pre-wrap">{display(field, after)}</div>
        </div>
      ))}
      {rows.size > 0 && (
        <div
          className={cn(
            'grid items-center gap-x-1.5 gap-y-1',
            main && side ? 'grid-cols-[minmax(0,1fr)_auto_auto]' : 'grid-cols-[minmax(0,1fr)_auto]',
          )}
        >
          {side && (
            <div className="col-span-full grid grid-cols-subgrid text-right text-[10px] font-semibold tracking-wide whitespace-nowrap uppercase text-foreground/65">
              <span />
              {main && <span>Main deck</span>}
              <span>Sideboard</span>
            </div>
          )}
          {Array.from(rows, ([cardId, changes]) => (
            <div key={cardId} className="col-span-full grid min-w-0 grid-cols-subgrid items-center">
              <CardName cardId={cardId} cards={catalog?.cards} />
              {main && <BoardChange change={changes.get(1)} />}
              {side && <BoardChange change={changes.get(2)} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
