import type {
  DeckChoice,
  DeckLibrary,
  TournamentLibrary,
  TopCut,
} from '../../../shared/karabast/decks.ts';
import { getDeckFolderPath } from '../../../shared/lib/deckFolders.ts';

export const layouts = ['Library', 'Gallery', 'Spotlight'] as const;
export type Layout = (typeof layouts)[number];
export type Preferences = {
  layout?: Layout;
  lastUsed?: string;
  versionId?: string;
  autoLoad?: boolean;
  recent?: string[];
};
export type Shelf = DeckLibrary & {
  layout: Layout;
  lastUsed?: string;
  autoLoad?: boolean;
  pinned?: DeckChoice;
  tournaments?: Omit<TournamentLibrary, 'decks'>;
};

export function addTournaments(shelf: Shelf, { decks, events, meta }: TournamentLibrary) {
  // One object per deck keeps stars in sync across results and favorites.
  const ids = new Set(shelf.decks.map(d => d.id));
  shelf.decks.push(...decks.filter(d => !ids.has(d.id)));
  shelf.tournaments = { events, meta };
}

export function makeShelf(
  library: DeckLibrary,
  prefs?: Preferences,
  tournaments?: TournamentLibrary,
): Shelf {
  const shelf: Shelf = {
    ...library,
    decks: [...library.decks],
    counts: { ...library.counts },
    layout: prefs?.layout && layouts.includes(prefs.layout) ? prefs.layout : 'Library',
  };
  if (tournaments) addTournaments(shelf, tournaments);
  const ids = new Set(shelf.decks.map(d => d.id));
  shelf.recentIds = library.recentIds.filter(id => ids.has(id));
  // Older extensions stored confirmations as "recent". Only linked games
  // count as played, but keep the user's last usable selection.
  shelf.lastUsed = [prefs?.lastUsed, ...(prefs?.recent ?? []), library.lastPlayedId].find(
    (id): id is string => !!id && ids.has(id),
  );
  // A recent game or an older saved selection can suggest a deck in the
  // dialog. Only export the exact deck chosen after the sharing disclosure.
  shelf.autoLoad =
    !!shelf.lastUsed && prefs?.autoLoad === true && prefs.lastUsed === shelf.lastUsed;
  return shelf;
}

export const initialFolder = (shelf: Shelf) => (shelf.recentIds.length ? 'recent' : 'all');

export function organize(shelf: Shelf) {
  const paths = new Map(shelf.folders.map(f => [f.id, getDeckFolderPath(shelf.folders, f.id)]));
  const ranks = new Map(shelf.folders.map((f, i) => [f.id, i]));
  const folders = [...shelf.folders].sort((a, b) => {
    const one = paths.get(a.id)!,
      two = paths.get(b.id)!;
    for (let i = 0; i < Math.min(one.length, two.length); i++)
      if (one[i]!.id !== two[i]!.id) return ranks.get(one[i]!.id)! - ranks.get(two[i]!.id)!;
    return one.length - two.length;
  });
  const byId = new Map(shelf.decks.map(d => [d.id, d]));
  const groups = new Map<string, DeckChoice[]>();
  const menu = [
    { id: 'recent', name: 'Recent' },
    { id: 'all', name: 'All decks' },
    { id: 'favorites', name: 'Favorites' },
    ...folders,
    { id: 'unfiled', name: 'No folder' },
  ].map(({ id, name }) => {
    const chain = paths.get(id);
    groups.set(id, []);
    return {
      id,
      name,
      ancestors: chain?.slice(0, -1).map(f => f.id) ?? [],
      path: chain?.map(p => p.name).join(' / ') ?? name,
    };
  });
  for (const id of shelf.recentIds) {
    const d = byId.get(id);
    if (d) groups.get('recent')!.push(d);
  }
  for (const d of shelf.decks) {
    if (d.favorite) groups.get('favorites')!.push(d);
    if (!d.owned) continue;
    groups.get('all')!.push(d);
    if (!d.folderId) groups.get('unfiled')!.push(d);
    else for (const f of paths.get(d.folderId) ?? []) groups.get(f.id)!.push(d);
  }
  return {
    menu: menu.map(f => ({
      ...f,
      count: f.id === 'recent' ? shelf.recentIds.length : (shelf.counts[f.id] ?? 0),
    })),
    filter(folder: string, search: string, format: string, event?: TopCut) {
      const terms = search.toLowerCase().trim().split(/\s+/);
      const matches = (d: DeckChoice, player?: string | null) =>
        (!format || d.format === format) &&
        terms.every(term =>
          [d.name, d.leader, d.base, player, ...d.aspects].join(' ').toLowerCase().includes(term),
        );
      if (event)
        return event.entries.flatMap(entry => {
          const deck = byId.get(entry.deckId);
          return deck && matches(deck, entry.player) ? [deck] : [];
        });
      return (groups.get(folder) ?? []).filter(d => matches(d));
    },
  };
}

export function deckInput(
  origin: string,
  id: string | undefined,
  linkable: boolean,
  data: unknown,
) {
  return origin === 'https://swubase.com' && linkable === true && id && /^[a-f0-9-]{36}$/i.test(id)
    ? origin + '/decks/' + id
    : JSON.stringify(data);
}
