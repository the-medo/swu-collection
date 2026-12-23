import { mountPicker } from '../src/decks/picker.ts';
import { layouts, makeShelf, organize } from '../src/decks/model.ts';
import { deckPageSize } from '../../shared/karabast/decks.ts';
import type {
  CutBracket,
  DeckLibrary,
  DeckListItem,
  TournamentLibrary,
} from '../../shared/karabast/decks.ts';
declare const SAMPLE: DeckLibrary;
declare const EVENTS: TournamentLibrary;
declare const LISTS: DeckListItem[][];
const sample = SAMPLE,
  events = EVENTS;
const lists = LISTS;
if (new URLSearchParams(location.search).has('large')) {
  const decks = sample.decks.filter(d => d.owned);
  sample.folders = [];
  sample.decks = Array.from({ length: 604 }, (_, i) => {
    const source = decks[i % decks.length]!;
    return {
      ...source,
      id: String(i),
      name: source.name + ' · ' + (i + 1),
      folderId: null,
      favorite: i < 18,
    };
  });
  sample.counts = { all: 604, unfiled: 604, favorites: 19 };
}
let lastUsed = '0';
const page = new URLSearchParams(location.search).get('page') ?? undefined;
const lobby = new URLSearchParams(location.search).has('lobby');
async function sampleBracket(id: string): Promise<CutBracket> {
  const event = events.events.find(t => t.id === id)!;
  const game = (a: number, b: number, wins: number, losses: number) => {
    const p1Username = event.entries[a - 1].player!;
    const p2Username = event.entries[b - 1].player!;
    return {
      p1Username,
      p2Username,
      gameWin: wins,
      gameLose: losses,
      gameDraw: 0,
      winnerUsername: wins > losses ? p1Username : p2Username,
    };
  };
  const semis = [game(1, 4, 2, 1), game(3, 2, 0, 2)];
  const final = [game(1, 2, 2, 1)];
  if (event.size === 4) return [semis, final];
  return [[game(1, 8, 2, 0), game(5, 4, 1, 2), game(3, 6, 2, 1), game(2, 7, 2, 0)], semis, final];
}
async function show() {
  const group = document.querySelector('nav')!;
  const stage = document.querySelector('main')!;
  const host = document.createElement('div');
  const status = document.querySelector('output')!;
  stage.replaceChildren(host);
  group.replaceChildren();
  const layout = layouts.find(l => location.hash === '#' + l) ?? 'Library';
  const shelf = makeShelf(
    { ...sample, recentIds: page === 'all' ? [] : sample.recentIds },
    { layout, lastUsed, autoLoad: !location.search.includes('first-use') },
    events,
  );
  const picker = mountPicker(host, shelf, {
    page: async ({ folder, search, format, offset, lastUsed }) => {
      const filtered = organize(shelf).filter(folder, search, format);
      filtered.sort((a, b) => Number(b.id === lastUsed) - Number(a.id === lastUsed));
      const end = offset + deckPageSize;
      return { decks: filtered.slice(offset, end), nextOffset: end < filtered.length ? end : null };
    },
    lobby,
    joinQueue: lobby
      ? undefined
      : async deck => {
          status.textContent = 'Preview only · Quick Match with ' + deck.name;
        },
    privateBo3: lobby
      ? undefined
      : async deck => {
          status.textContent =
            'Preview only · Private best-of-three with ' +
            deck.name +
            '. Karabast provides the invite link in the lobby.';
        },
    tournaments: async () => events,
    bracket: sampleBracket,
    favorite: async () => {},
    list: async id => lists[Number(id.replace('cut-', '')) % lists.length]!,
    layout: chosen => {
      history.replaceState(null, '', '#' + chosen);
      mark(chosen);
    },
    apply: async (d, automatic) => {
      if (automatic) return;
      lastUsed = d.id;
      status.textContent = d.name + ' selected for this preview.';
    },
    native: () => {
      const back = document.createElement('button');
      back.textContent = 'Return to SWUBASE preview';
      back.onclick = show;
      const template = document.querySelector('template')!;
      stage.replaceChildren(template.content.cloneNode(true), back);
    },
  });
  function mark(mode: string) {
    for (const b of group.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.value === mode));
  }
  for (const [i, l] of layouts.entries()) {
    const button = document.createElement('button');
    button.textContent = '0' + (i + 1) + '   ' + l;
    button.value = l;
    button.onclick = () => {
      history.replaceState(null, '', '#' + l);
      show();
    };
    group.append(button);
  }
  mark(layout);
  await picker.preselect();
  if (!location.search.includes('inline')) picker.open(page);
}
window.addEventListener('hashchange', show);
show();
