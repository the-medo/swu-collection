import { useRef } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import {
  canvasLayouts,
  type CanvasGroup,
  type CanvasPage,
} from '../../../../../shared/types/canvas.ts';
import type { Layout } from '../../../../../shared/canvas/layout.ts';
import type { Editor } from './useEditor';

type Preset = Layout['layout'];
const descriptions: Record<Preset, string> = {
  row: 'Side by side, with each card fully visible.',
  column: 'A single vertical line of full cards.',
  grid: 'Even rows and columns for larger groups.',
  spread: 'An overlapping hand with straight edges.',
  fan: 'A curved hand with tilted cards.',
  stack: 'Show the top of each card in a vertical pile.',
  cascade: 'Step each card down and to the right.',
  ring: 'Arrange upright cards around an open center.',
  free: 'Keep positions and arrange cards by hand.',
};

// Coordinates are in a 76 × 44 viewBox, with a rotation about each card center.
const samples: Record<Preset, number[][]> = {
  row: [
    [12, 22],
    [29, 22],
    [46, 22],
    [63, 22],
  ],
  column: [
    [38, 8],
    [38, 22],
    [38, 36],
  ],
  grid: [
    [21, 11],
    [38, 11],
    [55, 11],
    [21, 33],
    [38, 33],
    [55, 33],
  ],
  spread: [
    [17, 22],
    [27, 22],
    [37, 22],
    [47, 22],
    [57, 22],
  ],
  fan: [
    [15, 27, -26],
    [26, 22, -13],
    [38, 20],
    [50, 22, 13],
    [61, 27, 26],
  ],
  stack: [
    [38, 12],
    [38, 19],
    [38, 26],
    [38, 33],
  ],
  cascade: [
    [23, 12],
    [33, 19],
    [43, 26],
    [53, 33],
  ],
  ring: [
    [38, 10],
    [58, 17],
    [54, 33],
    [22, 33],
    [18, 17],
  ],
  free: [
    [17, 27, -16],
    [33, 14, 9],
    [45, 31, -5],
    [61, 17, 17],
  ],
};

function Diagram({ name, small }: { name: Preset; small?: boolean }) {
  const scale = name === 'column' ? 0.62 : name === 'grid' || name === 'ring' ? 0.85 : 1;
  return (
    <svg viewBox="0 0 76 44" className={small ? 'h-4 w-6' : 'h-10 w-full'} aria-hidden="true">
      {samples[name].map(([x, y, a = 0], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${a}) scale(${scale})`}>
          <rect
            x={-7}
            y={-10}
            width={14}
            height={20}
            rx={2.5}
            className="fill-popover"
            stroke="currentColor"
            strokeWidth={small ? 2.8 : 1.5}
          />
          <rect
            x={-6}
            y={-9}
            width={12}
            height={18}
            rx={2}
            fill="currentColor"
            opacity={0.12 + i * 0.055}
          />
          {!small && (
            <path d="M-4 -5H4" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
          )}
        </g>
      ))}
    </svg>
  );
}

export function LayoutSliders({
  value,
  change,
}: {
  value: Layout;
  change: (value: Layout, key: string) => void;
}) {
  const { layout } = value;
  return (['gap', 'spread'] as const).map(field => {
    const show =
      field === 'gap'
        ? ['row', 'column', 'grid', 'fan'].includes(layout)
        : ['fan', 'stack', 'spread', 'cascade', 'ring'].includes(layout);
    if (!show) return null;
    const label = field === 'gap' ? 'Gap' : layout === 'ring' ? 'Radius' : 'Spread';
    return (
      <label key={field} className="flex items-center gap-3 text-xs">
        <span className="w-12">{label}</span>
        <input
          className="min-w-0 flex-1 accent-primary"
          type="range"
          aria-label={label}
          min="0"
          max="100"
          value={value[field]}
          onChange={ev => change({ ...value, [field]: ev.target.valueAsNumber }, field)}
        />
        <span className="w-6 text-right tabular-nums text-muted-foreground">{value[field]}</span>
      </label>
    );
  });
}

export function LayoutMenu({
  e,
  folder,
  name,
}: {
  e: Editor;
  folder?: CanvasGroup;
  name?: string;
}) {
  const { layout, gap, spread } = folder ?? e.layout;
  const value = { layout, gap, spread };
  // Try different arrangements against the original card sizes while the menu
  // is open. Never replay a snapshot after an unrelated edit or undo.
  const session = useRef<{ base: CanvasPage; last: CanvasPage } | null>(null);
  function apply(next: Layout, key?: string) {
    const previous = session.current;
    const base = previous?.last === e.page && next.layout !== 'free' ? previous.base : e.page;
    const last = e.arrangeCards(next, key, base);
    session.current = { base, last };
  }
  const title = name || e.group?.header || 'Selection';
  return (
    <Popover
      onOpenChange={open => {
        session.current = null;
        if (open && folder) {
          e.select(folder.members);
          e.setTool('select');
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={folder ? 'Layout for ' + name : 'Card layout'}
          title={'Change layout · ' + title}
          className={cn(
            'inline-flex shrink-0 items-center justify-center gap-1 rounded-md border text-xs font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent',
            folder
              ? 'h-7 border-transparent bg-muted/65 px-1.5 text-muted-foreground hover:text-foreground'
              : 'h-8 border-transparent px-1.5 hover:bg-accent',
          )}
        >
          <Diagram name={layout} small />
          <span className="capitalize">{folder ? layout : 'Layout'}</span>
          <ChevronDown className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Choose card layout"
        className={cn(
          workspaceTheme,
          'amp-block w-[min(312px,94vw)] max-h-[var(--radix-popover-content-available-height)] space-y-3 overflow-y-auto rounded-xl p-3',
        )}
        side={folder && !e.drawer ? 'right' : 'top'}
        sideOffset={8}
        collisionPadding={8}
      >
        <div className="flex items-baseline justify-between gap-2 text-sm font-semibold">
          <span className="truncate">{title}</span>
          <span className="shrink-0 text-xs font-normal text-muted-foreground">
            {e.cards.length} {e.cards.length === 1 ? 'card' : 'cards'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {canvasLayouts.map(preset => (
            <button
              type="button"
              key={preset}
              aria-pressed={preset === layout}
              title={descriptions[preset]}
              className="relative flex flex-col items-center rounded-lg border bg-muted/25 px-1 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
              onClick={() => apply({ ...value, layout: preset })}
            >
              {preset === layout && <Check className="absolute top-1 right-1 size-3" />}
              <Diagram name={preset} />
              {preset[0].toUpperCase() + preset.slice(1)}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{descriptions[layout]}</p>
        <LayoutSliders value={value} change={apply} />
      </PopoverContent>
    </Popover>
  );
}
