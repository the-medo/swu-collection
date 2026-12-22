import { useState, type MouseEvent, type ReactNode } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CircleOff,
  Folder,
  FolderOpen,
  GalleryVerticalEnd,
  Heading,
  Layers,
  Lock,
  Search,
  SquareDashed,
  StickyNote,
  Type,
  X,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { getCardImageUrl } from '@/components/app/global/cardImageLib';
import { cn } from '@/lib/utils';
import { toggleSelection, visible } from '../../../../../shared/canvas/geometry.ts';
import type { CanvasGroup, CanvasObject } from '../../../../../shared/types/canvas.ts';
import type { Editor } from './useEditor';
import { Grip, LayerList } from './LayerList';
import { useFolder } from './useFolder';
import { LayoutMenu } from './LayoutMenu';

const icons = {
  headline: Heading,
  title: Heading,
  text: Type,
  note: StickyNote,
  arrow: ArrowUpRight,
  highlight: SquareDashed,
  card: GalleryVerticalEnd,
};
const kindLabel = {
  headline: 'Headline',
  title: 'Title',
  text: 'Text',
  note: 'Note',
  arrow: 'Arrow',
  highlight: 'Highlight',
  card: 'Card',
};

function itemInfo(o: CanvasObject, e: Editor) {
  if (o.kind === 'card') {
    const card = e.catalog[o.cardId],
      v = card?.variants[o.variantId];
    return {
      name: card?.title ?? o.cardId,
      detail: [
        card?.subtitle,
        v ? v.set.toUpperCase() + ' ' + v.cardNo : 'Missing printing',
        o.face === 'back' && 'Back',
      ]
        .filter(Boolean)
        .join(' · '),
      image: getCardImageUrl(v?.image[o.face]),
    };
  }
  const text =
    o.kind === 'headline' && o.mode === 'linked' ? e.draft.title : 'text' in o ? o.text : '';
  if (o.kind === 'arrow' && o.end.targetId) {
    const target = e.page.objects.find(item => item.id === o.end.targetId);
    const group = e.page.groups.find(g => g.id === o.end.targetId);
    const label =
      target?.kind === 'card'
        ? (e.catalog[target.cardId]?.title ?? target.cardId)
        : target?.kind === 'headline' && target.mode === 'linked'
          ? e.draft.title
          : target
            ? ('text' in target && target.text) || kindLabel[target.kind]
            : group?.header || 'Group header';
    return { name: 'Arrow to ' + label, detail: 'Attached arrow' };
  }
  return { name: text || kindLabel[o.kind], detail: text ? kindLabel[o.kind] : '' };
}

function Preview({ item, grid = false }: { item: Item; grid?: boolean }) {
  const { o, image } = item;
  const Icon = icons[o.kind];
  return (
    <span
      className={cn(
        'relative grid shrink-0 touch-none place-items-center overflow-hidden rounded bg-muted text-muted-foreground',
        grid ? 'h-20 w-full' : 'h-9 w-7',
      )}
    >
      <Icon
        className={grid ? 'size-6' : 'size-4'}
        style={'color' in o ? { color: o.color } : undefined}
      />
      {image && (
        <img
          alt=""
          loading="lazy"
          src={image}
          key={image}
          onError={ev => {
            ev.currentTarget.hidden = true;
          }}
          className="absolute inset-0 size-full bg-muted object-contain"
        />
      )}
    </span>
  );
}

type Item = ReturnType<typeof itemInfo> & { o: CanvasObject; index: number };
type Select = (ev: MouseEvent, ids: string[]) => void;
const selectable =
  'rounded-lg hover:bg-muted/70 aria-pressed:bg-[var(--workspace-soft)] aria-pressed:text-[var(--workspace-accent)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary/50';
const draggable =
  'relative cursor-grab active:cursor-grabbing data-dragging:opacity-40 data-[drop=into]:bg-primary/20 data-[drop=into]:outline-2 data-[drop=into]:outline-primary before:absolute before:inset-x-0 before:h-0.5 before:rounded-full before:bg-primary data-[drop=before]:before:top-0 data-[drop=after]:before:bottom-0 before:hidden data-[drop=before]:before:block data-[drop=after]:before:block';
const moveHint = 'Drag to move. With the keyboard, press M, then ↑ or ↓ and Enter. Escape cancels.';

function Rename({
  value,
  group = false,
  onFinish,
}: {
  value: string;
  group?: boolean;
  onFinish: (value?: string) => void;
}) {
  return (
    <textarea
      autoFocus
      rows={1}
      className="w-full min-w-0 resize-none rounded-md border border-primary bg-background px-2 py-1.5 text-sm"
      aria-label={group ? 'Rename group' : 'Rename title'}
      maxLength={group ? 120 : 1200}
      defaultValue={value}
      onFocus={ev => ev.currentTarget.select()}
      onKeyDown={ev => {
        if (ev.nativeEvent.isComposing) return;
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.currentTarget.value = value;
          ev.currentTarget.blur();
        } else if (ev.key === 'Enter' && (group || !ev.shiftKey)) {
          ev.preventDefault();
          ev.currentTarget.blur();
        }
      }}
      onBlur={ev => onFinish(ev.target.value === value ? undefined : ev.target.value)}
    />
  );
}

function Section({
  label,
  children,
  ids,
  selected,
  onSelect,
  filtering = false,
  group,
  layoutMenu,
  rename,
  onRename,
  grid,
}: {
  label: string;
  children: ReactNode;
  ids: string[];
  selected: string[];
  onSelect: Select;
  filtering?: boolean;
  group?: CanvasGroup;
  layoutMenu?: ReactNode;
  rename?: ReactNode;
  onRename?: () => void;
  grid?: boolean;
}) {
  const { closed, toggle } = useFolder(group?.id);
  const expanded = filtering || !closed;
  const count = ids.filter(id => selected.includes(id)).length;
  const Icon = group ? (expanded ? FolderOpen : Folder) : Layers;
  return (
    <div
      data-folder={group?.id}
      data-category={group ? undefined : label}
      className={grid ? 'col-span-full' : undefined}
    >
      <div className="flex items-center gap-0.5">
        <button
          className="rounded-md p-1 hover:bg-muted"
          aria-expanded={expanded}
          disabled={filtering}
          aria-label={(expanded ? 'Collapse ' : 'Expand ') + label}
          onClick={toggle}
        >
          {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        {rename ?? (
          <button
            data-move={group?.id}
            data-name={label}
            aria-description={group ? moveHint : undefined}
            aria-pressed={count === ids.length}
            onClick={ev => onSelect(ev, ids)}
            onDoubleClick={onRename}
            onKeyDown={ev => {
              if (ev.key === 'F2') onRename?.();
            }}
            title={group ? 'Double-click to rename · ' + moveHint : undefined}
            className={cn(
              selectable,
              group && draggable,
              'flex min-w-0 flex-1 items-center gap-1.5 px-1 py-2 text-left',
            )}
          >
            {group && <Grip />}
            <Icon
              className={cn(
                'size-4 shrink-0 text-muted-foreground',
                group && 'text-[var(--workspace-accent)]',
              )}
            />
            <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
            <span className="rounded-md bg-muted px-1.5 text-xs tabular-nums">
              {count > 0 && count !== ids.length ? count + '/' + ids.length : ids.length}
            </span>
          </button>
        )}
        {!rename && layoutMenu}
      </div>
      {expanded && (
        <div
          className={cn('ml-3 border-l pl-2', grid ? 'grid grid-cols-3 gap-1.5' : 'space-y-0.5')}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function CanvasObjects({ e }: { e: Editor }) {
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string>();
  const mode = e.workspace.objects;
  const objects = e.page.objects.filter(visible);
  const cards = objects.filter(o => o.kind === 'card');
  const anyCount = cards.some(c => c.showAmount);
  const groups = new Map(e.page.groups.flatMap(g => g.members.map(id => [id, g] as const)));
  const term = query.trim().toLowerCase();
  const items = objects
    .map((o, index) => ({ o, index: index + 1, ...itemInfo(o, e) }))
    .reverse()
    .filter(({ o, name, detail }) =>
      [name, detail, kindLabel[o.kind], groups.get(o.id)?.header]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  const select: Select = (ev, ids) => {
    const extend = ev.shiftKey || ev.metaKey || ev.ctrlKey || e.multi;
    e.select(extend ? toggleSelection(e.selected, ids) : ids);
    e.setTool('select');
    if (!extend) e.setDrawer(false);
  };
  const row = (item: Item) => {
    const { o, name, detail, index } = item,
      Icon = icons[o.kind];
    const compact = mode === 'list',
      grid = mode === 'grid';
    const count = o.kind === 'card' ? 'Count ' + o.amount + (o.showAmount ? '' : ' (hidden)') : '';
    const title = [name, detail, count, 'Layer ' + index].filter(Boolean).join(' · ');
    const editable = !o.locked && (o.kind === 'headline' || o.kind === 'title');
    if (editable && renaming === o.id)
      return (
        <Rename
          key={o.id}
          value={o.kind === 'headline' && o.mode === 'linked' ? e.draft.title : o.text}
          onFinish={value => {
            setRenaming(undefined);
            if (value !== undefined) e.editText(o.id, value);
          }}
        />
      );
    return (
      <button
        key={o.id}
        data-layer={o.id}
        data-move={o.id}
        data-name={name}
        aria-description={moveHint}
        aria-label={title}
        title={title + '\n' + moveHint}
        aria-pressed={e.selected.includes(o.id)}
        onClick={ev => select(ev, [o.id])}
        onDoubleClick={editable ? () => setRenaming(o.id) : undefined}
        onKeyDown={ev => {
          if (editable && ev.key === 'F2') setRenaming(o.id);
        }}
        className={cn(
          selectable,
          draggable,
          'flex min-w-0 w-full items-center gap-1.5 px-1 py-1.5 text-left',
          grid && 'flex-col gap-1 p-1',
          compact && 'px-2 py-1.5',
        )}
      >
        {o.locked ? <Lock aria-label="Locked" className="size-3.5 shrink-0" /> : !grid && <Grip />}
        {compact ? (
          <>
            <span className="w-5 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
              {index}
            </span>
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          </>
        ) : (
          <Preview item={item} grid={grid} />
        )}
        <span className={cn('min-w-0 flex-1', grid && 'w-full text-center text-[11px]')}>
          <span className="block truncate font-medium">{name}</span>
          {!compact && !grid && detail && (
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        {o.kind === 'card' && (
          <span
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] tabular-nums',
              grid && 'absolute top-1 right-1 bg-black/80 text-white',
            )}
          >
            {!o.showAmount && <CircleOff aria-hidden className="size-3" />}×{o.amount}
          </span>
        )}
      </button>
    );
  };
  function section(
    key: string,
    label: string,
    rows: Item[],
    children: ReactNode,
    group?: CanvasGroup,
  ) {
    if (!rows.length) return null;
    return (
      <Section
        key={key}
        label={label}
        ids={group?.members ?? rows.map(item => item.o.id)}
        selected={e.selected}
        onSelect={select}
        filtering={!!term}
        grid={mode === 'grid'}
        group={group}
        layoutMenu={group && <LayoutMenu e={e} folder={group} name={label} />}
        onRename={group ? () => setRenaming(group.id) : undefined}
        rename={
          group && renaming === group.id ? (
            <Rename
              group
              value={group.header}
              onFinish={value => {
                setRenaming(undefined);
                if (value !== undefined) e.updateGroup({ header: value }, undefined, group.id);
              }}
            />
          ) : undefined
        }
      >
        {children}
      </Section>
    );
  }
  function folder(group: CanvasGroup, members: Item[]) {
    const ordered = members
      .slice()
      .sort((a, b) => group.members.indexOf(a.o.id) - group.members.indexOf(b.o.id));
    return section(
      group.id,
      group.header || 'Group ' + (e.page.groups.indexOf(group) + 1),
      ordered,
      ordered.map(row),
      group,
    );
  }
  function groupedRows(rows: Item[]) {
    const folders = new Map<CanvasGroup, Item[]>();
    for (const item of rows) {
      const group = groups.get(item.o.id);
      if (!group) continue;
      const folder = folders.get(group);
      if (folder) folder.push(item);
      else folders.set(group, [item]);
    }
    // Keep each folder at the frontmost member's layer.
    return rows.map(item => {
      const group = groups.get(item.o.id);
      if (!group) return row(item);
      const members = folders.get(group)!;
      return members[0] === item ? folder(group, members) : null;
    });
  }
  function content() {
    if (!items.length)
      return (
        <p className="py-2 text-center text-muted-foreground">
          {term ? 'No matching objects' : 'Add a card, text or a shape above.'}
        </p>
      );
    if (mode !== 'type') return groupedRows(items);
    const byType = (key: string, label: string, rows: Item[]) =>
      section(key, label, rows, groupedRows(rows));
    return (
      <>
        {byType(
          'cards',
          'Cards',
          items.filter(({ o }) => o.kind === 'card'),
        )}
        {byType(
          'text',
          'Headlines and text',
          items.filter(({ o }) => 'text' in o && o.kind !== 'note'),
        )}
        {byType(
          'notes',
          'Notes',
          items.filter(({ o }) => o.kind === 'note'),
        )}
        {byType(
          'shapes',
          'Arrows and highlights',
          items.filter(({ o }) => o.kind === 'arrow' || o.kind === 'highlight'),
        )}
      </>
    );
  }
  return (
    <div className="space-y-2.5 text-xs" data-objects={mode}>
      {!!cards.length && (
        <label className="flex cursor-pointer items-center justify-between gap-2">
          Show card counts
          <Switch
            aria-label="Show all card counts"
            checked={anyCount}
            onCheckedChange={showAmount =>
              e.change(
                o => (o.kind === 'card' ? { ...o, showAmount } : o),
                undefined,
                cards.map(c => c.id),
              )
            }
          />
        </label>
      )}
      <LayerList
        e={e}
        search={
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={ev => setQuery(ev.target.value)}
              aria-label="Find objects"
              placeholder="Find objects…"
              className="h-8 px-8 text-xs"
            />
            {query && (
              <button
                aria-label="Clear filter"
                className="absolute top-2 right-2"
                onClick={() => setQuery('')}
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        }
      >
        <div className={mode === 'grid' ? 'grid grid-cols-3 gap-1.5' : 'space-y-0.5'}>
          {content()}
        </div>
      </LayerList>
    </div>
  );
}
