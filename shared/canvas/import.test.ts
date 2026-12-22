import { test, expect } from 'bun:test';
import { cardList } from '../../server/db/lists.ts';
import { SwuAspect } from '../../types/enums.ts';
import { draftSchema, type CanvasPage } from '../types/canvas.ts';
import { bounds, boundsOf, headerFrame } from './geometry.ts';
import { canvasSections, canvasFromSections, type CanvasSource } from './import.ts';

const leader = 'sabine-wren--galvanized-revolutionary',
  base = 'energy-conversion-lab';
const marine = 'battlefield-marine',
  wing = 'wing-leader';
function verify(page: CanvasPage) {
  const boxes = [
    ...page.objects.map(o => boundsOf(page, o)),
    ...page.groups.map(g =>
      boundsOf(page, { ...headerFrame(page, g), kind: 'title', color: '#ffffff', text: g.header }),
    ),
  ];
  const overflow = boxes.some(
    b => b.left < 0 || b.top < 0 || b.bottom > page.height || b.right > page.width,
  );
  expect(overflow).toBe(false);
  const overlap = boxes.some((b, i) =>
    boxes
      .slice(i + 1)
      .some(a => b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top),
  );
  expect(overlap).toBe(false);
}

function verifyDeck(page: CanvasPage) {
  verify(page);
  const titleBottom = boundsOf(page, page.objects[0]).bottom;
  const first = page.groups[0];
  const leaders = first.layout === 'column' ? bounds(page, first.members) : undefined;
  let previous: ReturnType<typeof headerFrame> | undefined;
  let bottom = titleBottom;
  const size = headerFrame(page, page.groups[0]).fontSize;
  for (const group of page.groups) {
    const header = headerFrame(page, group);
    const cards = bounds(page, group.members);
    expect(header.fontSize).toBe(size);
    expect(header.y - header.h / 2).toBeGreaterThan(titleBottom);
    expect(header.y + header.h / 2).toBeLessThan(cards.top);
    if (leaders && group === first) continue;
    if (leaders) expect(cards.left).toBeGreaterThan(leaders.right);
    if (previous && Math.abs(header.y - previous.y) < 0.001) {
      expect(header.x - header.w / 2).toBeGreaterThan(previous.x + previous.w / 2);
    } else expect(header.y - header.h / 2).toBeGreaterThan(bottom);
    previous = header;
    bottom = Math.max(bottom, cards.bottom);
  }
}
test('deck snapshots preserve separate boards, counts, both leaders and card artwork without notes', () => {
  const source = {
    kind: 'deck' as const,
    title: 'Test deck',
    leaders: [leader, 'hera-syndulla--spectre-two'],
    base,
    cards: [
      { cardId: marine, board: 1, quantity: 3, note: 'Private note' },
      { cardId: wing, board: 1, quantity: 0 },
      { cardId: marine, board: 2, quantity: 1 },
      { cardId: wing, board: 3, quantity: 2 },
    ],
  };
  const sections = canvasSections(source, cardList);
  expect(sections.map(s => s.optional)).toEqual([undefined, undefined, 'sideboard', 'maybeboard']);
  const draft = canvasFromSections(
    source.title,
    sections.filter(s => s.optional !== 'maybeboard'),
    cardList,
  );
  expect(JSON.stringify(draft)).not.toContain('Private note');
  const page = draftSchema.parse(draft).document.pages[0];
  const cards = page.objects.filter(o => o.kind === 'card');
  expect(cards).toHaveLength(5);
  expect(cards.filter(c => c.cardId === marine).map(c => c.amount)).toEqual([3, 1]);
  expect(cards[0].w).toBeGreaterThan(cards[0].h);
  expect(cards[0].showAmount).toBe(false);
  expect(cards[3].showAmount).toBe(true);
  expect(page.background.aspects).toContain(SwuAspect.AGGRESSION);
  expect(page.background.aspects).toContain(SwuAspect.COMMAND);
  expect(page.groups.map(g => g.header)).toEqual(['Leaders & base', 'Main deck', 'Sideboard']);
  expect(page.groups[0].layout).toBe('column');
  expect(cards[0].x).toBe(cards[1].x);
  expect(cards[1].x).toBe(cards[2].x);
  expect(cards[0].y).toBeLessThan(cards[1].y);
  expect(cards[1].y).toBeLessThan(cards[2].y);
  expect(cards[2].x).toBeLessThan(cards[3].x);
  expect(cards[4].y).toBeGreaterThan(cards[3].y);
  verifyDeck(page);
  const second = canvasFromSections(source.title, sections, cardList);
  expect(second.document.pages[0].groups[3].header).toBe('Maybeboard');
  expect(second.document.pages[0].objects[1].id).not.toBe(cards[0].id);
});

test('each physical copy keeps its number and the selected leader is counted once in a limited deck', () => {
  const source: CanvasSource = {
    kind: 'limited',
    title: 'Limited',
    leaders: [leader],
    base,
    cards: {
      1: { cardId: leader, location: 'pool' },
      4: { cardId: leader, location: 'pool' },
      12: { cardId: marine, location: 'deck' },
      21: { cardId: marine, location: 'pool' },
      28: { cardId: wing, location: 'trash' },
    },
  };
  const sections = canvasSections(source, cardList);
  expect(sections.map(s => s.entries.map(c => c.cardPoolNumber))).toEqual([
    [1, undefined],
    [12],
    [4, 21],
    [28],
  ]);
  const draft = canvasFromSections(
    source.title,
    sections.filter(s => s.optional !== 'trash'),
    cardList,
  );
  const page = draftSchema.parse(draft).document.pages[0];
  const cards = page.objects.filter(o => o.kind === 'card');
  expect(cards.map(c => c.cardPoolNumber)).toEqual([1, undefined, 12, 4, 21]);
  expect(page.groups.map(g => g.header)).toEqual([
    'Leader & base',
    'Main deck',
    'Unused leaders',
    'Unused cards',
  ]);
  expect(cards[2].w).toBeCloseTo(cards[4].w);
  expect(page.groups[2].members).toEqual([cards[3].id]);
  expect(page.groups[3].members).toEqual([cards[4].id]);
  verifyDeck(page);
});

test('every pool grouping fits all 250 physical copies with separate objects', () => {
  const ids = [leader, base, marine, marine, wing, ...Object.keys(cardList).slice(0, 245)];
  const source: CanvasSource = {
    kind: 'pool',
    title: 'Pool',
    cards: Object.fromEntries(ids.map((id, i) => [i + 1, id])),
  };
  for (const by of ['aspect', 'cost', 'type', 'rarity', 'none'] as const) {
    const sections = canvasSections(source, cardList, by);
    const header = {
      aspect: 'Command',
      cost: 'Cost 2',
      type: 'Ground units',
      rarity: 'Common',
      none: 'Card pool',
    }[by];
    expect(sections.slice(0, 2).map(s => s.header)).toEqual(['Leaders', 'Bases']);
    expect(sections.find(s => s.header === header)?.entries.map(c => c.cardPoolNumber)).toEqual(
      expect.arrayContaining([3, 4]),
    );
    const draft = canvasFromSections(source.title, sections, cardList);
    const page = draftSchema.parse(draft).document.pages[0];
    const cards = page.objects.filter(o => o.kind === 'card');
    expect(cards).toHaveLength(250);
    expect(page.groups.every(group => group.headerFontSize === undefined)).toBe(true);
    expect(cards.every(c => !c.showAmount && c.amount === 1)).toBe(true);
    expect(cards.map(o => o.cardPoolNumber).sort((a, b) => a! - b!)).toEqual(
      ids.map((_, i) => i + 1),
    );
    verify(page);
  }
});

test('grouping affects only the main deck, sorting applies once within each folder', () => {
  const source: CanvasSource = {
    kind: 'deck',
    title: 'Mixed',
    leaders: [leader],
    base,
    cards: [wing, 'open-fire', 'fallen-lightsaber', 'waylay', marine, 'precision-fire']
      .map((cardId, i) => ({ cardId, board: 1, quantity: i === 3 ? 3 : 1 }))
      .concat([
        { cardId: marine, board: 2, quantity: 2 },
        { cardId: wing, board: 3, quantity: 3 },
      ]),
  };
  const sections = canvasSections(source, cardList, 'type');
  expect(sections.map(s => s.header)).toEqual([
    'Leader & base',
    'Ground units',
    'Space units',
    'Events',
    'Upgrades',
    'Sideboard',
    'Maybeboard',
  ]);
  for (const [sort, expected] of [
    ['cost', ['precision-fire', 'open-fire', 'waylay']],
    ['name', ['open-fire', 'precision-fire', 'waylay']],
    ['amount', ['waylay', 'open-fire', 'precision-fire']],
  ] as const) {
    const draft = canvasFromSections(source.title, sections, cardList, {
      sort,
      copies: 'hidden',
      totals: false,
    });
    const page = draftSchema.parse(draft).document.pages[0];
    const cards = page.objects.filter(o => o.kind === 'card');
    expect(page.groups.every(g => !g.showTotal)).toBe(true);
    expect(cards.every(c => !c.showAmount)).toBe(true);
    expect(cards.filter(c => c.cardId === marine).map(c => c.amount)).toEqual([1, 2]);
    const headings = page.groups.map(g => headerFrame(page, g));
    expect(headings[1].y).toBeCloseTo(headings[2].y);
    expect(headings[1].x).toBeLessThan(headings[2].x);
    expect(headings[5].y).toBeGreaterThan(headings[4].y);
    expect(page.groups[3].members.map(id => cards.find(c => c.id === id)?.cardId)).toEqual([
      ...expected,
    ]);
    verifyDeck(page);
  }
  const expanded = canvasFromSections(source.title, sections, cardList, {
    sort: 'amount',
    copies: 'separate',
  });
  const page = draftSchema.parse(expanded).document.pages[0];
  const cards = page.objects.filter(o => o.kind === 'card');
  expect(cards).toHaveLength(15);
  expect(cards.every(c => c.amount === 1 && !c.showAmount)).toBe(true);
  expect(page.groups[3].members.map(id => cards.find(c => c.id === id)?.cardId)).toEqual([
    'waylay',
    'waylay',
    'waylay',
    'open-fire',
    'precision-fire',
  ]);
  expect(page.groups[5].members).toHaveLength(2);
  expect(page.groups[6].members).toHaveLength(3);
  verifyDeck(page);
  expect(() =>
    canvasFromSections(
      'Big',
      [{ header: 'Main', entries: [{ cardId: wing, amount: 300 }] }],
      cardList,
      { copies: 'separate' },
    ),
  ).toThrow('fewer cards');
  expect(() =>
    canvasFromSections(
      'Too many folders',
      Array.from({ length: 24 }, () => ({
        header: 'Folder',
        entries: [{ cardId: marine, amount: 1 }],
      })),
      cardList,
    ),
  ).toThrow('Too many groups');
});

test('Deck Image rows wrap after eight cards and keep smaller sections together', () => {
  const source: CanvasSource = {
    kind: 'deck',
    title: 'Mixed types',
    leaders: [leader],
    base,
    cards: [
      { cardId: marine, board: 1, quantity: 13 },
      { cardId: wing, board: 1, quantity: 2 },
      { cardId: 'open-fire', board: 1, quantity: 4 },
      { cardId: 'waylay', board: 2, quantity: 1 },
    ],
  };
  const draft = canvasFromSections(
    source.title,
    canvasSections(source, cardList, 'type'),
    cardList,
    { copies: 'separate' },
  );
  const page = draftSchema.parse(draft).document.pages[0];
  const ground = page.objects.filter(c => c.kind === 'card').filter(c => c.cardId === marine);
  expect(ground).toHaveLength(13);
  expect(ground.filter(c => c.y === ground[0].y)).toHaveLength(8);
  const [, units, space, events, sideboard] = page.groups.map(g => headerFrame(page, g));
  expect(space.y).toBeGreaterThan(units.y);
  expect(space.y).toBeCloseTo(events.y);
  expect(sideboard.y).toBeGreaterThan(events.y);
  verifyDeck(page);
});

test('a full cost curve fits without losing numbered copies or mixing locations', () => {
  const costs = [0, 1, 2, 3, 4, 5, 6, 7, 9, null];
  const catalog = {
    ...cardList,
    ...Object.fromEntries(costs.map((cost, i) => ['c' + i, { ...cardList[marine]!, cost }])),
  };
  const source: CanvasSource = {
    kind: 'limited',
    title: 'Full curve',
    leaders: [leader],
    base,
    cards: {
      ...Object.fromEntries(
        Array.from({ length: 293 }, (_, i) => [
          i + 1,
          { cardId: 'c' + (i % 10), location: 'deck' },
        ]),
      ),
      294: { cardId: base, location: 'pool' },
      295: { cardId: base, location: 'pool' },
      296: { cardId: marine, location: 'pool' },
      297: { cardId: leader, location: 'deck' },
      298: { cardId: leader, location: 'trash' },
      299: { cardId: wing, location: 'trash' },
    },
  };
  const sections = canvasSections(source, catalog, 'cost');
  expect(sections.map(s => s.header)).toEqual([
    'Leader & base',
    'Cost 0',
    'Cost 1',
    'Cost 2',
    'Cost 3',
    'Cost 4',
    'Cost 5',
    'Cost 6',
    'Cost 7+',
    'No cost',
    'Unused cards',
    'Trash',
  ]);
  const draft = canvasFromSections(source.title, sections, catalog, { sort: 'number' });
  const page = draftSchema.parse(draft).document.pages[0];
  const cards = page.objects.filter(o => o.kind === 'card');
  expect(page.groups).toHaveLength(14);
  expect(Math.min(...cards.map(c => c.h))).toBeGreaterThan(22);
  expect(new Set(cards.map(c => c.cardPoolNumber)).size).toBe(299);
  const numbers = page.groups[8].members.map(id => cards.find(c => c.id === id)?.cardPoolNumber);
  expect(numbers.slice(0, 4)).toEqual([8, 9, 18, 19]);
  verifyDeck(page);
});

test('a leaderless deck wraps cards inside the main section before starting the sideboard', () => {
  const source: CanvasSource = {
    kind: 'deck',
    title: 'Large deck',
    leaders: [],
    base: null,
    cards: [
      { cardId: marine, board: 1, quantity: 55 },
      { cardId: wing, board: 2, quantity: 1 },
    ],
  };
  const draft = canvasFromSections(source.title, canvasSections(source, cardList), cardList, {
    copies: 'separate',
  });
  const page = draftSchema.parse(draft).document.pages[0];
  expect(page.groups.map(g => g.layout)).toEqual(['grid', 'row']);
  verifyDeck(page);
});

test('a preview variant can be imported and an unavailable or empty selection is never silently saved', () => {
  const catalog = { preview: { ...cardList[marine]!, cardId: 'preview', preview: true } };
  const draft = canvasFromSections(
    'Preview',
    [{ header: 'Main deck', entries: [{ cardId: 'preview', amount: 3 }] }],
    catalog,
  );
  expect(draft.document.pages[0].objects[1]).toMatchObject({ cardId: 'preview', amount: 3 });
  expect(() => canvasFromSections('', [], cardList)).toThrow('no cards');
  const entries = [{ cardId: 'missing', amount: 1 }];
  expect(() => canvasFromSections('', [{ header: 'Unknown', entries }], cardList)).toThrow(
    'missing',
  );
  expect(() =>
    canvasFromSections(
      '',
      [{ header: 'Too many', entries: Array(300).fill(entries[0]) }],
      cardList,
    ),
  ).toThrow('fewer cards');
});
