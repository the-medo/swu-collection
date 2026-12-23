import { useState } from 'react';
import { History, X } from 'lucide-react';
import { CommandGroup, CommandItem } from '@/components/ui/command.tsx';
import { readRecentSearches, writeRecentSearches, type RecentSearch } from './searchHistory.ts';
import { titles, type Category } from './results.ts';

type Props = {
  storageKey: string;
  category: Category;
  onSelect: (search: RecentSearch) => void;
  focusInput: () => void;
};

export function RecentSearches({ storageKey, category, onSelect, focusInput }: Props) {
  const [history, setHistory] = useState(() => readRecentSearches(storageKey));
  const [failed, setFailed] = useState(false);
  const items = history.filter(item => category === 'all' || item.category === category);
  if (!items.length) return null;

  function remove(item?: RecentSearch) {
    // A different tab may have recorded another search since the dialog opened.
    const next = item
      ? readRecentSearches(storageKey).filter(
          entry => entry.category !== item.category || entry.q !== item.q,
        )
      : [];
    const saved = writeRecentSearches(storageKey, next);
    setFailed(!saved);
    if (saved) setHistory(next);
    focusInput();
  }

  return (
    <CommandGroup heading="Recent searches" className="relative">
      {category === 'all' && (
        <button
          type="button"
          className="absolute right-2 top-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => remove()}
          aria-label="Clear recent searches"
        >
          Clear all
        </button>
      )}
      {items.map(item => (
        <div key={item.category + ':' + item.q} className="flex items-center gap-1">
          <CommandItem
            value={`recent-${item.category}-${item.q}`}
            onSelect={() => onSelect(item)}
            className="min-w-0 flex-1 cursor-pointer gap-3 rounded-xl px-3 py-2.5 data-[selected=true]:bg-[var(--workspace-soft)]"
          >
            <History className="text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{item.q}</span>
            <span className="text-xs text-muted-foreground">{titles[item.category]}</span>
          </CommandItem>
          <button
            type="button"
            aria-label={`Remove ${item.q} from recent searches in ${titles[item.category]}`}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => remove(item)}
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
      {failed && (
        <p role="alert" className="px-3 text-xs">
          Couldn’t clear recent searches. Try again.
        </p>
      )}
    </CommandGroup>
  );
}
