import { Switch } from '@/components/ui/switch';
import {
  Check,
  ChevronDown,
  PanelsTopLeft,
  RotateCcw,
  type LucideIcon,
  SquareSplitVertical,
  PanelRight,
  RectangleHorizontal,
  PanelTop,
  PlusSquare,
  Search,
  Layers,
  ListTree,
  LayoutGrid,
  ListOrdered,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import type { Editor } from './useEditor';
import type { Workspace } from './useWorkspace';

type Choice<T extends keyof Workspace> = [Workspace[T], string, LucideIcon];
function Options<T extends keyof Workspace>({
  title,
  field,
  options,
  e,
}: {
  title: string;
  field: T;
  options: Choice<T>[];
  e: Editor;
}) {
  return (
    <div role="group" aria-label={title} className="space-y-1">
      <div className="px-1 text-xs font-medium text-muted-foreground">{title}</div>
      <div className={options.length === 4 ? 'grid grid-cols-2 gap-1' : 'grid grid-cols-3 gap-1'}>
        {options.map(([key, label, Icon]) => (
          <button
            key={String(key)}
            aria-pressed={e.workspace[field] === key}
            className="relative flex flex-col items-center gap-1.5 rounded-lg border px-1 py-2 text-xs hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() => e.configure({ [field]: key })}
          >
            {e.workspace[field] === key && <Check className="absolute right-1 top-1 size-3" />}
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function WorkspaceMenu({ e }: { e: Editor }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Workspace"
          title="Workspace layout"
          className="shrink-0 gap-1.5"
        >
          <PanelsTopLeft />
          <span className="hidden xl:inline">Workspace</span>
          <ChevronDown className="hidden size-3 xl:block" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="amp-block w-[min(330px,94vw)] max-h-[var(--radix-popover-content-available-height)] space-y-4 overflow-y-auto rounded-xl p-3.5 text-sm"
        aria-label="Workspace layout"
      >
        <div className="flex items-center justify-between">
          <strong>Workspace</strong>
          <Button size="xs" variant="ghost" onClick={() => e.configure('reset')}>
            <RotateCcw />
            Reset
          </Button>
        </div>
        <label className="flex items-center justify-between gap-2 text-sm">
          Snap to guides
          <Switch
            checked={e.workspace.snapping}
            onCheckedChange={snapping => e.configure({ snapping })}
          />
        </label>
        <details className="text-xs">
          <summary className="cursor-pointer">Keyboard shortcuts</summary>
          <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <kbd>V / H</kbd>
            <span>Select / pan</span>
            <kbd>A / R</kbd>
            <span>Arrow / highlight</span>
            <kbd>T / N</kbd>
            <span>Add text / note</span>
            <kbd>L</kbd>
            <span>Lock / unlock selection</span>
            <kbd>S / Alt-drag</kbd>
            <span>Toggle / bypass snapping</span>
            <kbd>0</kbd>
            <span>Fit slide</span>
            <kbd>Shift + arrows</kbd>
            <span>Move 10 pixels</span>
            <kbd>Ctrl / ⌘ + G</kbd>
            <span>Group / ungroup</span>
            <kbd>Ctrl / ⌘ + D</kbd>
            <span>Duplicate</span>
            <kbd>Ctrl / ⌘ + C / V</kbd>
            <span>Copy / paste between canvases</span>
          </div>
        </details>
        <Options
          e={e}
          title="Selection controls"
          field="controls"
          options={[
            ['strip', 'Strip', RectangleHorizontal],
            ['side', 'Side panel', PanelRight],
            ['split', 'Split', SquareSplitVertical],
          ]}
        />
        <Options
          e={e}
          title="Add content"
          field="content"
          options={[
            ['toolbar', 'Toolbar', PanelTop],
            ['menu', 'Add menu', PlusSquare],
            ['search', 'Card search', Search],
          ]}
        />
        <Options
          e={e}
          title="Objects"
          field="objects"
          options={[
            ['layers', 'Layers', Layers],
            ['type', 'By type', ListTree],
            ['grid', 'Thumbnails', LayoutGrid],
            ['list', 'Compact', ListOrdered],
          ]}
        />
        <p className="text-xs text-muted-foreground">These choices apply in this browser.</p>
      </PopoverContent>
    </Popover>
  );
}
