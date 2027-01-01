import { useEffect, useState } from 'react';
import {
  ChevronRight,
  Folder,
  FolderOpen,
  Globe2,
  History,
  Layers,
  Star,
  FolderMinus,
} from 'lucide-react';
import { useDeckFolders } from '@/api/deck-folders/useDeckFolders.ts';
import { getDeckFolderPath } from '../../../../../../shared/lib/deckFolders.ts';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  DeckPickerResults,
  type DeckPickerSelectionProps,
  type DeckPickerSource,
} from './DeckPickerResults.tsx';

const collections = [
  { id: 'recent', name: 'Last played', icon: History },
  { id: 'mine', name: 'Your decks', icon: Layers },
  { id: 'favorites', name: 'Favorites', icon: Star },
  { id: 'public', name: 'Public decks', icon: Globe2 },
] as const;

export function DeckLibrary({
  userId,
  initialSource,
  search,
  searching,
  ...results
}: DeckPickerSelectionProps & {
  userId: string;
  initialSource: DeckPickerSource;
  search: string;
  searching: boolean;
}) {
  const folders = useDeckFolders(userId);
  const [sidebar, setSidebar] = useState(() => window.matchMedia('(min-width: 48rem)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 48rem)');
    const update = () => setSidebar(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const items = folders.data ?? [];
  const [chosen, setChosen] = useState<string>();
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const value = chosen ?? initialSource;
  const source = collections.find(c => c.id === value);
  const folderId = source ? undefined : value;
  const path = folderId ? getDeckFolderPath(items, folderId) : [];
  const label =
    source?.name ??
    (value === 'unfiled' ? 'Unfiled decks' : path.map(f => f.name).join(' / ') || 'Folder');
  const toggle = (id: string) =>
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const renderFolders = (parentId: string | null, depth = 0): React.ReactNode =>
    items
      .filter(f => f.parentId === parentId)
      .map(f => {
        const nested = items.some(child => child.parentId === f.id);
        const expanded = !collapsed.has(f.id);
        const Icon = value === f.id || (nested && expanded) ? FolderOpen : Folder;
        return (
          <div key={f.id}>
            <div className="flex items-center" style={{ paddingLeft: Math.min(depth, 3) * 10 }}>
              {nested ? (
                <button
                  type="button"
                  className="grid h-8 w-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? 'Collapse' : 'Expand'} ${f.name}`}
                  onClick={() => toggle(f.id)}
                >
                  <ChevronRight size={14} className={expanded ? 'rotate-90' : ''} />
                </button>
              ) : (
                <span className="w-5 shrink-0" />
              )}
              <button
                type="button"
                className="cf-folder"
                aria-pressed={value === f.id}
                onClick={() => setChosen(f.id)}
                title={f.name}
                aria-label={f.name}
              >
                <Icon size={15} />
                <span className="truncate">{f.name}</span>
                <small aria-hidden className="ml-auto tabular-nums">
                  {f.deckCount}
                </small>
              </button>
            </div>
            {nested && expanded && renderFolders(f.id, depth + 1)}
          </div>
        );
      });
  return (
    <Tabs
      orientation={sidebar ? 'vertical' : 'horizontal'}
      className="cf-library flex min-h-0 flex-1 flex-col md:flex-row"
      value={source?.id ?? 'mine'}
      onValueChange={setChosen}
    >
      <div className="cf-library-nav">
        <TabsList
          aria-label="Deck collections"
          className="flex h-auto items-stretch gap-[3px] rounded-none bg-transparent p-0 md:flex-col"
        >
          {collections.map(({ id, name, icon: Icon }) => (
            <TabsTrigger key={id} value={id} onClick={() => setChosen(id)}>
              <Icon size={16} />
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
        <div role="group" aria-label="Folders" className="hidden md:block">
          <p className="mt-4 mb-2 border-t px-2 pt-4 text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
            Folders
          </p>
          {folders.isPending && <p className="p-2 text-xs">Loading folders…</p>}
          {renderFolders(null)}
          <button
            className="cf-folder w-full"
            type="button"
            aria-pressed={value === 'unfiled'}
            onClick={() => setChosen('unfiled')}
          >
            <FolderMinus size={15} />
            Unfiled decks
          </button>
        </div>
        {folders.isError && (
          <Button variant="outline" type="button" size="sm" onClick={() => void folders.refetch()}>
            Retry folders
          </Button>
        )}
      </div>
      <div className="flex flex-1 min-w-0 min-h-0 flex-col">
        <div className="flex min-h-10 items-center justify-between gap-2 border-b bg-muted/20 px-3 md:px-4 text-xs font-semibold">
          <span title={label} className="truncate">
            {label}
          </span>
          <select
            aria-label="Deck folder"
            className="max-w-[53%] rounded border bg-card px-2 py-1 md:hidden"
            value={folderId ?? (source?.id === 'mine' ? 'mine' : '')}
            onChange={event => setChosen(event.target.value)}
          >
            <option value="" disabled>
              Folders
            </option>
            <option value="mine">All decks</option>
            {items.map(f => (
              <option key={f.id} value={f.id}>
                {getDeckFolderPath(items, f.id)
                  .map(p => p.name)
                  .join(' / ')}
              </option>
            ))}
            <option value="unfiled">Unfiled decks</option>
          </select>
        </div>
        <TabsContent
          key={value + search}
          value={source?.id ?? 'mine'}
          className="m-0 min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 md:p-4 focus-visible:ring-inset"
          tabIndex={0}
        >
          {searching ? (
            <p role="status" className="p-3 text-xs">
              Searching…
            </p>
          ) : (
            <DeckPickerResults
              {...results}
              source={source?.id ?? 'mine'}
              folderId={folderId}
              search={search}
            />
          )}
        </TabsContent>
      </div>
    </Tabs>
  );
}
