import { test, expect } from 'bun:test';
import {
  initialFolder,
  makeShelf,
  organize,
  addTournaments,
  deckInput,
} from '../src/decks/model.ts';
import type { DeckLibrary, TournamentLibrary } from '../../shared/karabast/decks.ts';
const sample: DeckLibrary = {
  counts: { all: 3, favorites: 2, x: 2, y: 1, unfiled: 1 },
  formats: ['Premier', 'Eternal'],
  lastPlayedId: 'b',
  recentIds: ['b', 'a'],
  folders: [
    { id: 'y', parentId: 'x', name: 'League' },
    { id: 'x', parentId: null, name: 'Premier' },
    { id: 'z', parentId: null, name: 'Empty' },
  ],
  decks: ['a', 'b', 'c', 'external'].map((id, i) => ({
    id,
    name: 'Deck ' + id,
    folderId: ['x', 'y', null, null][i],
    format: i === 1 ? 'Eternal' : 'Premier',
    owned: i !== 3,
    favorite: i === 3 || i === 0,
    artwork: { leader: null, second: null, base: null },
    leader: 'Sabine Wren',
    base: 'Echo Base',
    aspects: ['Command'],
  })),
};
test('only a selection made after disclosure can be exported automatically', () => {
  expect(makeShelf(sample).autoLoad).toBe(false);
  expect(makeShelf(sample, { lastUsed: 'a' }).autoLoad).toBe(false);
  expect(makeShelf(sample, { lastUsed: 'a', autoLoad: true }).autoLoad).toBe(true);
  const fallback = makeShelf(sample, { lastUsed: 'deleted', autoLoad: true });
  expect(fallback.lastUsed).toBe('b');
  expect(fallback.autoLoad).toBe(false);
});
test('filter respects nested folders, formats, multiple terms and unfiled decks', () => {
  const shelf = makeShelf(sample);
  const { menu, filter } = organize(shelf);
  expect(menu.map(m => [m.path, m.count])).toEqual([
    ['Recent', 2],
    ['All decks', 3],
    ['Favorites', 2],
    ['Premier', 2],
    ['Premier / League', 1],
    ['Empty', 0],
    ['No folder', 1],
  ]);
  expect(filter('x', 'eCho wReN', 'Eternal').map(d => d.id)).toEqual(['b']);
  expect(filter('y', 'command', 'Premier')).toHaveLength(0);
  expect(filter('unfiled', '', '').map(d => d.id)).toEqual(['c']);
  expect(filter('all', 'missing', '')).toHaveLength(0);
  expect(filter('favorites', '', '').map(d => d.id)).toEqual(['a', 'external']);
});
test('recent follows actual play order even when a different deck was confirmed locally', () => {
  expect(makeShelf(sample).lastUsed).toBe('b');
  const shelf = makeShelf(sample, { layout: 'Gallery', recent: ['deleted', 'c', 'c'] });
  expect(shelf.layout).toBe('Gallery');
  expect(shelf.lastUsed).toBe('c');
  expect(initialFolder(shelf)).toBe('recent');
  expect(
    organize(shelf)
      .filter('recent', '', '')
      .map(d => d.id),
  ).toEqual(['b', 'a']);
});
test('old games and stale IDs do not trigger Recent', () => {
  const shelf = makeShelf({ ...sample, recentIds: ['unknown'] }, { lastUsed: 'external' });
  expect(initialFolder(shelf)).toBe('all');
  expect(shelf.lastUsed).toBe('external');
  expect(makeShelf({ ...sample, decks: [] }, { lastUsed: 'deleted' }).lastUsed).toBeUndefined();
});
test('top cuts preserve placement order, search by player and share stars without copying decks', () => {
  const source = structuredClone(sample);
  const data: TournamentLibrary = {
    meta: 'Current',
    events: [
      {
        id: 'one',
        name: 'PQ',
        country: 'CZ',
        size: 4,
        attendance: 32,
        date: '2026-12-10',
        entries: [
          { placement: 1, deckId: 'winner', player: 'Pilot', record: '7–0–0' },
          { placement: 2, deckId: 'external', player: 'Agent', record: '6–1–0' },
        ],
      },
    ],
    decks: [source.decks[3]!, { ...source.decks[3]!, id: 'winner', favorite: false }],
  };
  const shelf = makeShelf(source);
  addTournaments(shelf, data);
  expect(shelf.decks).toHaveLength(5);
  const { filter } = organize(shelf);
  expect(filter('all', '', '', data.events[0]).map(d => d.id)).toEqual(['winner', 'external']);
  const matches = filter('all', 'pilot sabine', '', data.events[0]);
  expect(matches).toHaveLength(1);
  matches[0]!.favorite = true;
  expect(
    organize(shelf)
      .filter('favorites', '', '')
      .map(d => d.id),
  ).toContain('winner');
  expect(
    organize(shelf)
      .filter('all', '', '')
      .map(d => d.id),
  ).not.toContain('winner');
  expect(makeShelf(source, { lastUsed: 'winner' }, data).lastUsed).toBe('winner');
});

test('folder totals and formats are independent of the loaded summaries', () => {
  const shelf = makeShelf({
    ...sample,
    decks: [sample.decks[1]!],
    counts: { ...sample.counts, all: 604 },
  });
  const { menu } = organize(shelf);
  expect(menu.map(m => m.count)).toEqual([1, 604, 2, 2, 1, 0, 1]);
  expect(shelf.formats).toContain('Premier');
});

test('production uses the selected reference for linkable decks only', () => {
  const parent = crypto.randomUUID(),
    saved = crypto.randomUUID();
  const data = { metadata: { name: 'Example' }, deckID: parent };
  const origin = 'https://swubase.com';
  for (const id of [parent, saved]) {
    expect(deckInput(origin, id, true, data)).toBe(origin + '/decks/' + id);
    expect(deckInput(origin, id, false, data)).toBe(JSON.stringify(data));
    expect(deckInput('https://dev.example', id, true, data)).toBe(JSON.stringify(data));
  }
});
