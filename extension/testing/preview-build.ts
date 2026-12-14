import { selectDefaultVariant } from '../../server/lib/cards/selectDefaultVariant.ts';
import type { CardList } from '../../lib/swu-resources/types.ts';
import type { DeckLibrary, TournamentLibrary } from '../../shared/karabast/decks.ts';

// Only the standalone design preview uses example decks and the static catalog.
const cards: CardList = await Bun.file('server/db/json/card-list.json').json();
const samples = [
  ['Sabine Rush', 'sabine-wren--galvanized-revolutionary', 'energy-conversion-lab', 'events'],
  ['Vader Control', 'darth-vader--dark-lord-of-the-sith', 'dagobah-swamp', 'events'],
  ['Han Midrange', 'han-solo--audacious-smuggler', 'echo-base', 'testing'],
  ['Leia Rebels', 'leia-organa--alliance-general', 'tarkintown', 'league'],
  ['Luke Blue', 'luke-skywalker--faithful-friend', 'security-complex', 'league'],
  ['Boba Bounce', 'boba-fett--collecting-the-bounty', 'chopper-base', 'archive', 'Eternal'],
  ['Jedi Tempo', 'anakin-skywalker--what-it-takes-to-win', 'data-vault', 'testing'],
  ['Unlimited Power', 'emperor-palpatine--galactic-ruler', 'level-1313', 'archive', 'Eternal'],
  ['Rey Restore', 'rey--more-than-a-scavenger', 'echo-base', ''],
  ['Jyn Ambush', 'jyn-erso--resisting-oppression', 'capital-city', 'testing'],
  ['Yoda Force', 'yoda--sensing-darkness', 'jabba-s-palace', 'events'],
  ['Separatist Swarm', 'count-dooku--face-of-the-confederacy', 'tarkintown', ''],
];
const sample: DeckLibrary = {
  counts: { all: 12, favorites: 5, events: 5, league: 2, archive: 2, testing: 3, unfiled: 2 },
  formats: ['Premier', 'Eternal'],
  recentIds: ['0', '1', '2', '3', '4', '6'],
  lastPlayedId: '0',
  folders: [
    { id: 'events', name: 'Competitive', parentId: null },
    { id: 'league', name: 'Weekly league', parentId: 'events' },
    { id: 'testing', name: 'Playtesting', parentId: null },
    { id: 'archive', name: 'Archive', parentId: null },
  ],
  decks: samples.map(([name, leader, base, folder, format], i) => {
    const l = cards[leader]!,
      b = cards[base]!;
    return {
      id: String(i),
      name,
      folderId: folder || null,
      format: format || 'Premier',
      leader: l.title,
      base: b.title,
      owned: true,
      favorite: [0, 2, 4, 8].includes(i),
      artwork: {
        leader: l.variants[selectDefaultVariant(l)!]!.image.front,
        second: null,
        base: b.variants[selectDefaultVariant(b)!]!.image.front,
      },
      aspects: [...new Set([...l.aspects, ...b.aspects])],
    };
  }),
};
const events: TournamentLibrary = {
  meta: 'Icons 27',
  decks: sample.decks.map((d, i) => ({
    ...d,
    id: 'cut-' + i,
    name: 'PQ · ' + d.name,
    format: 'Premier',
    owned: false,
    folderId: null,
    favorite: i === 6,
  })),
  events: [
    'PQ · Prague, CZ',
    'PQ · Vienna, AT',
    'PQ · Barcelona, ES',
    'PQ · Paris, FR',
    'PQ · Sheffield, UK',
    'PQ · Milan, IT',
  ].map((name, i) => ({
    id: String(i),
    name,
    country: ['CZ', 'AT', 'ES', 'FR', 'GB', 'IT'][i],
    date: ['2026-12-12', '2026-12-11', '2026-12-06', '2026-12-06', '2026-11-29', '2026-11-28'][i],
    attendance: [124, 86, 92, 42, 102, 88][i],
    size: i === 3 ? 4 : 8,
    entries: ['RedFive', 'KayTwo', 'Northstar', 'Echo7', 'Tala', 'Orbital', 'Nova', 'Deckard']
      .slice(0, i === 3 ? 4 : 8)
      .map((player, j) => ({
        deckId: 'cut-' + ((i + j + 6) % 12),
        placement: j + 1,
        player,
        record: ['10–0–0', '8–1–1', '7–2–0', '6–2–1', '6–2–0', '6–2–0', '6–2–0', '5–2–1'][j],
      })),
  })),
};
// Populate each sample list from its aspects so the preview also exercises
// long names, sideboards and scrolling without contacting a user account.
const lists = sample.decks.map((deck, i) => {
  const pool = Object.values(cards).flatMap(card =>
    card &&
    ['Unit', 'Event', 'Upgrade'].includes(card.type) &&
    card.aspects.length &&
    card.aspects.every(a => deck.aspects.includes(a))
      ? [
          {
            name: card.name,
            image: card.variants[selectDefaultVariant(card) ?? '']?.image.front ?? null,
          },
        ]
      : [],
  );
  return pool.slice(i, i + 23).map((card, index) => ({
    ...card,
    board: index < 18 ? 1 : 2,
    count: index < 14 ? 3 : 2,
  }));
});
sample.decks.push(events.decks[6]!);
const build = await Bun.build({
  entrypoints: ['extension/testing/preview.ts'],
  target: 'browser',
  format: 'iife',
  define: {
    SAMPLE: JSON.stringify(sample),
    EVENTS: JSON.stringify(events),
    LISTS: JSON.stringify(lists),
  },
});
if (!build.success) throw new AggregateError(build.logs);
const html = await Bun.file('extension/testing/preview.html').text();
const script = await build.outputs[0].text();
await Bun.write(
  'frontend/.swubase/deck-picker.html',
  html.replace('<!--preview-->', () => '<script>' + script + '</script>'),
);
