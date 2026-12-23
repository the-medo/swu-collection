import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownWideNarrow,
  EyeOff,
  FlipHorizontal2,
  Minus,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { clamp, type Bounds } from '../../../../../shared/canvas/geometry.ts';
import { Action } from './Action';
import { LayoutMenu } from './LayoutMenu';
import { SelectionInspector } from './SelectionInspector';
import { VariantDialog } from './VariantDialog';
import type { Editor } from './useEditor';

type View = { width: number; height: number };
type Area = { box: Bounds; view: View; preferBelow?: boolean };
const clearance = 21; // 15 px handle gap and 6 px viewport margin

// The controls are HTML siblings of the artboard. They stay at screen size
// when zooming and never participate in pointer gestures or the saved scene.
function Floating({
  box,
  view,
  side,
  preferBelow,
  measureTop,
  children,
}: {
  side: 'above' | 'below' | 'right' | 'top';
  children: ReactNode;
  measureTop?: (h: number) => void;
} & Area) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [pinned, setPinned] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    const node = ref.current!;
    const measure = () => {
      setSize({ width: node.offsetWidth, height: node.offsetHeight });
      measureTop?.(node.offsetHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measureTop]);
  const { width: w, height: h } = size;
  const margin = 6,
    gap = clearance - margin;
  let left = (box.left + box.right - w) / 2;
  let top = box.top - gap - h;
  if (side === 'right') {
    const right = box.right + gap,
      west = box.left - gap - w;
    if (right + w + margin <= view.width || west >= margin) {
      left = right + w + margin <= view.width ? right : west;
      top = (box.top + box.bottom - h) / 2;
    } else if (top < margin) top = box.bottom + gap;
  } else if (
    side === 'below' ||
    (side === 'above' &&
      (preferBelow || top < margin) &&
      box.bottom + gap + h <= view.height - margin)
  ) {
    top = box.bottom + gap;
  }
  return (
    <div
      ref={ref}
      data-controls={side}
      onPointerDownCapture={ev => {
        // Keep the button under the mouse for repeated Size clicks.
        if (ev.pointerType === 'mouse' && (ev.target as Element).closest('[data-size-controls]')) {
          const { offsetLeft, offsetTop } = ev.currentTarget;
          setPinned({ left: offsetLeft, top: offsetTop });
        } else setPinned(undefined);
      }}
      onPointerLeave={() => setPinned(undefined)}
      onPointerCancel={() => setPinned(undefined)}
      role="group"
      aria-label={side === 'below' ? 'Card counts' : 'Selection controls'}
      className={cn(
        'absolute z-20 flex w-max max-w-[calc(100%-12px)] max-h-[calc(100%-12px)] overflow-auto flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-popover p-1.5 text-xs text-popover-foreground shadow-lg ring-1 ring-black/5',
        side === 'right' && 'w-60 flex-col flex-nowrap items-stretch gap-2 p-2.5',
      )}
      style={{
        left: clamp(pinned?.left ?? left, margin, view.width - w - margin),
        top: clamp(pinned?.top ?? top, margin, view.height - h - margin),
        visibility: w ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>
  );
}

function Counts({ e }: { e: Editor }) {
  const cards = e.cards.filter(c => c.showAmount);
  const amount = cards.every(c => c.amount === cards[0].amount) ? cards[0].amount : 'Mix';
  const increment = (v: number) =>
    e.change(o =>
      o.kind === 'card' && o.showAmount ? { ...o, amount: clamp(o.amount + v, 1, 999) } : o,
    );
  return (
    <div className="flex items-center justify-between gap-1">
      <span className="px-1 text-xs font-medium">{cards.length === 1 ? 'Count' : 'Counts'}</span>
      <div className="flex items-center rounded-lg border bg-muted/50">
        <Action
          className="size-7"
          label="Decrease count"
          onClick={() => increment(-1)}
          disabled={cards.every(c => c.amount <= 1)}
        >
          <Minus />
        </Action>
        <span className="min-w-5 text-center text-sm font-semibold tabular-nums" aria-live="polite">
          {amount}
        </span>
        <Action
          className="size-7"
          label="Increase count"
          onClick={() => increment(1)}
          disabled={cards.every(c => c.amount >= 999)}
        >
          <Plus />
        </Action>
      </div>
      <Button
        size="xs"
        variant="ghost"
        className="gap-1 px-1.5"
        aria-label="Hide counts"
        title="Hide counts"
        onClick={() => e.change(o => (o.kind === 'card' ? { ...o, showAmount: false } : o))}
      >
        <EyeOff />
        Hide
      </Button>
    </div>
  );
}

function SortMenu({ e }: { e: Editor }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="iconMedium" variant="ghost" aria-label="Sort cards" title="Sort cards">
          <ArrowDownWideNarrow />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label="Sort cards"
        className="w-52 rounded-xl p-1.5"
        collisionPadding={8}
        sideOffset={10}
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Sort {e.cards.length} cards by
        </DropdownMenuLabel>
        {(
          [
            ['cost', 'Cost', 'Low to high'],
            ['aspect', 'Aspect', ''],
            ['name', 'Name', 'A–Z'],
            ['type', 'Type', 'A–Z'],
            ['amount', 'Count', 'High to low'],
          ] as const
        ).map(([field, label, order]) => (
          <DropdownMenuItem
            key={field}
            className="h-9 justify-between rounded-md"
            aria-label={label}
            onSelect={() => e.sortSelection(field)}
          >
            {label}
            {order && <span className="text-xs text-muted-foreground">{order}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Size({ e }: { e: Editor }) {
  return (
    <div className="flex items-center justify-between gap-0.5">
      <span className="px-1 font-medium">Size</span>
      <div data-size-controls className="flex items-center rounded-lg border">
        <Action label="Shrink selection" className="size-7" onClick={() => e.scale(0.9)}>
          <Minus />
        </Action>
        <Action label="Enlarge selection" className="size-7" onClick={() => e.scale(1.1)}>
          <Plus />
        </Action>
      </div>
    </div>
  );
}

export function SelectionControls({ e, box, view }: { e: Editor } & Area) {
  const [splitHeight, setSplitHeight] = useState(0);
  if (e.locked) return null;
  if (box.bottom < 0 || box.top > view.height || box.right < 0 || box.left > view.width)
    return null;
  const card = e.single?.kind === 'card' ? e.single : undefined;
  const data = card ? e.catalog[card.cardId] : undefined;
  const side = e.workspace.controls === 'side' && view.width > 540 && view.height > 220;
  const showCounts = e.onlyCards && e.cards.some(c => c.showAmount);
  const hasHeader = e.page.groups.some(
    g => (g.header || g.showTotal) && g.members.some(id => e.selected.includes(id)),
  );
  const split =
    e.workspace.controls === 'split' &&
    showCounts &&
    (!hasHeader || !!e.group) &&
    box.top >= Math.max(68, splitHeight + clearance) &&
    view.height - box.bottom >= 68;
  const canFlip = card && data?.variants[card.variantId]?.image.back;
  return (
    <>
      <Floating
        side={side ? 'right' : split ? 'top' : 'above'}
        measureTop={split ? setSplitHeight : undefined}
        box={box}
        view={view}
        preferBelow={hasHeader}
      >
        {side && (
          <span className="truncate border-b pb-2 font-semibold">
            {data?.title || e.group?.header || e.single?.kind || e.selected.length + ' selected'}
          </span>
        )}
        {!split && showCounts && <Counts e={e} />}
        {showCounts && !side && !split && (
          <div className="mx-1 hidden h-5 w-px bg-border sm:block" />
        )}
        <Size e={e} />
        <div
          className={cn(
            'flex flex-wrap items-center justify-center gap-0.5',
            side && 'justify-between border-t pt-2',
          )}
        >
          {card && <VariantDialog e={e} />}
          {data?.type === 'Leader' && (
            <Button
              variant="ghost"
              size="xs"
              className="gap-1 px-2"
              title={canFlip ? 'Flip leader' : 'Back artwork unavailable'}
              disabled={!canFlip}
              onClick={() => e.flipOrReplace()}
            >
              <FlipHorizontal2 />
              Flip
            </Button>
          )}
          {e.onlyCards && e.cards.length > 1 && <SortMenu e={e} />}
          {e.onlyCards && (e.cards.length > 1 || e.group) && <LayoutMenu e={e} />}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="xs"
                variant="ghost"
                className="gap-1 px-2"
                aria-label="Selection details"
                title="Selection details"
              >
                <SlidersHorizontal />
                {(!card || (side && !canFlip)) && 'Details'}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              aria-label="Selection details"
              className="amp-block max-h-[var(--radix-popover-content-available-height)] w-[min(295px,92vw)] space-y-3 overflow-y-auto rounded-xl p-3 text-sm"
            >
              <SelectionInspector e={e} />
            </PopoverContent>
          </Popover>
        </div>
      </Floating>
      {split && (
        <Floating side="below" box={box} view={view}>
          <Counts e={e} />
        </Floating>
      )}
    </>
  );
}
