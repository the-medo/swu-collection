import type { CardList } from '../../lib/swu-resources/types.ts';
import { selectDefaultVariant } from '../../server/lib/cards/selectDefaultVariant.ts';
import type { DeckCard } from '../../types/ZDeckCard.ts';
import { SwuArena, SwuAspect, SwuRarity } from '../../types/enums.ts';
import { aspectSortValue } from '../lib/aspectLib.ts';
import {
  blankCanvas,
  canvasObjectLimit,
  defaultLayout,
  pageHeight,
  pageWidth,
  type CanvasCard,
  type CanvasSourceLink,
  type CanvasGroup,
  type CanvasDraft,
  type CanvasPage,
} from '../types/canvas.ts';
import { newCard } from './editing.ts';
import { headerText, headerLabelWidth } from './geometry.ts';
import { compareCards, type CardSort } from './layout.ts';

type DeckInfo = { leaders: string[]; base: string | null };
type Numbered<T> = Partial<Record<number, T>>;
type Location = 'pool' | 'deck' | 'trash';
export type CanvasSource = { title: string } & (
  | ({ kind: 'deck'; cards: Pick<DeckCard, 'board' | 'cardId' | 'quantity'>[] } & DeckInfo)
  | ({ kind: 'limited'; cards: Numbered<{ cardId: string; location: Location }> } & DeckInfo)
  | { kind: 'pool'; cards: Numbered<string> }
);
export type ImportGrouping = 'none' | 'type' | 'cost' | 'aspect' | 'rarity';
export type ImportOptions = {
  sort: CardSort | 'number';
  copies: 'counts' | 'hidden' | 'separate';
  totals: boolean;
};
type Entry = { cardId: string; amount: number; cardPoolNumber?: number };
export type Section = {
  header: string;
  entries: Entry[];
  // Deck sections carry their placement through optional board filtering.
  fromDeck?: boolean;
  leadersAndBase?: boolean;
  optional?: 'sideboard' | 'maybeboard' | 'unused' | 'trash';
};

const rarities = Object.values(SwuRarity);

function grouping(card: CardList[string], by: ImportGrouping): [number, string] {
  if (card?.type === 'Leader') return [-2, 'Leaders'];
  if (card?.type === 'Base') return [-1, 'Bases'];
  switch (by) {
    case 'type':
      if (card?.type === 'Unit') {
        if (card.arenas[0] === SwuArena.GROUND) return [0, 'Ground units'];
        if (card.arenas[0] === SwuArena.SPACE) return [1, 'Space units'];
      }
      if (card?.type === 'Event') return [2, 'Events'];
      if (card?.type === 'Upgrade') return [3, 'Upgrades'];
      return [4, 'Other'];
    case 'rarity': {
      const index = card ? rarities.indexOf(card.rarity) : -1;
      return index < 0 ? [rarities.length, 'Other'] : [index, rarities[index]];
    }
    case 'cost':
      if (card?.cost == null) return [8, 'No cost'];
      return card.cost >= 7 ? [7, 'Cost 7+'] : [card.cost, 'Cost ' + card.cost];
    case 'aspect': {
      const aspect =
        card?.aspects.find(a => a !== SwuAspect.HEROISM && a !== SwuAspect.VILLAINY) ??
        card?.aspects[0];
      return aspect ? [aspectSortValue[aspect], aspect] : [7, 'Neutral'];
    }
    case 'none':
      return [0, 'Card pool'];
  }
}

function groupEntries(entries: Entry[], catalog: CardList, by: ImportGrouping, pool = false) {
  // Pool leaders and bases still get dedicated folders when the rest
  // of the pool is imported as one group.
  if (by === 'none' && !pool) return [{ header: 'Main deck', entries }];
  const groups = new Map<number, Section>();
  for (const entry of entries) {
    const [key, label] = grouping(catalog[entry.cardId], by);
    const group = groups.get(key) ?? { header: label, entries: [] as Entry[] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([, group]) => group);
}

export function canvasSections(
  source: CanvasSource,
  catalog: CardList,
  by: ImportGrouping = source.kind === 'pool' ? 'aspect' : 'none',
): Section[] {
  if (source.kind === 'pool') {
    const entries = Object.entries(source.cards).flatMap(([number, cardId]) =>
      cardId ? [{ cardId, amount: 1, cardPoolNumber: Number(number) }] : [],
    );
    return groupEntries(entries, catalog, by, true);
  }
  const startingCards: Entry[] = [...source.leaders, ...(source.base ? [source.base] : [])].map(
    cardId => ({ cardId, amount: 1 }),
  );
  const header =
    (source.leaders.length ? (source.leaders.length === 1 ? 'Leader' : 'Leaders') : '') +
    (source.base ? (source.leaders.length ? ' & base' : 'Base') : '');
  const sections: Section[] = [{ header, entries: startingCards, leadersAndBase: true }];
  if (source.kind === 'deck') {
    const board = (n: number) =>
      source.cards
        .filter(c => c.board === n && c.quantity > 0)
        .map(c => ({ cardId: c.cardId, amount: c.quantity }));
    sections.push(
      ...groupEntries(board(1), catalog, by),
      { header: 'Sideboard', entries: board(2), optional: 'sideboard' },
      { header: 'Maybeboard', entries: board(3), optional: 'maybeboard' },
    );
  } else {
    const locations: Record<Location, Entry[]> = { deck: [], pool: [], trash: [] };
    const priority = { deck: 0, pool: 1, trash: 2 };
    const copies = Object.entries(source.cards)
      .filter((pair): pair is [string, NonNullable<(typeof pair)[1]>] => !!pair[1])
      .sort(([, a], [, b]) => priority[a.location] - priority[b.location]);
    for (const [number, copy] of copies) {
      const cardPoolNumber = Number(number);
      // A chosen leader also occurs in the numbered pool. Consume exactly
      // one matching copy. A basic base may come from outside the pool.
      const chosen = startingCards.find(
        c => c.cardId === copy.cardId && c.cardPoolNumber === undefined,
      );
      if (chosen) chosen.cardPoolNumber = cardPoolNumber;
      else locations[copy.location].push({ cardId: copy.cardId, amount: 1, cardPoolNumber });
    }
    sections.push(
      ...groupEntries(locations.deck, catalog, by),
      { header: 'Unused cards', entries: locations.pool, optional: 'unused' },
      { header: 'Trash', entries: locations.trash, optional: 'trash' },
    );
  }
  return sections.filter(s => s.entries.length > 0).map(s => ({ ...s, fromDeck: true }));
}

type Block = Omit<Section, 'entries' | 'fromDeck'> & { cards: CanvasCard[] };

function addGroup(
  page: CanvasPage,
  block: Block,
  layout: CanvasGroup['layout'],
  totals: boolean,
  headerFontSize?: number,
) {
  const group: CanvasGroup = {
    ...defaultLayout,
    id: crypto.randomUUID(),
    header: block.header,
    ...(headerFontSize && { headerFontSize }),
    showTotal: totals && !block.leadersAndBase,
    gap: 16,
    members: block.cards.map(c => c.id),
    layout,
  };
  page.groups.push(group);
  return group;
}

// Follow DeckImage's reading order. Keep the leader(s) and base in their
// own column, then pack complete neighboring sections from left to right.
function placeDeck(page: CanvasPage, blocks: Block[], totals: boolean) {
  const top = 108,
    height = pageHeight - top - 32;
  const fontSize = Math.max(16, Math.min(28, Math.round(220 / blocks.length)));
  const heading = fontSize * 2.4;
  const leaders = blocks.find(b => b.leadersAndBase);
  const leftWidth = leaders ? 380 : 0;
  const leftGap = leaders && blocks.length > 1 ? 48 : 0;
  const available = pageWidth - 88 - leftWidth - leftGap;
  const gutter = 26;
  Object.assign(page.objects[0], { y: 58, h: 84, fontSize: 60 });

  const cells = blocks.flatMap(block => {
    page.objects.push(...block.cards);
    const group = addGroup(page, block, block.leadersAndBase ? 'column' : 'row', totals, fontSize);
    if (block.leadersAndBase) return [];
    return [
      {
        block,
        group,
        label: headerLabelWidth(headerText(page, group), fontSize),
        width: Math.max(...block.cards.map(c => c.w)),
        height: Math.max(...block.cards.map(c => c.h)),
      },
    ];
  });
  // DeckImage can grow vertically. On a fixed page, widen the grid for
  // dense decks and individual copies, keeping eight slots for typical lists.
  const count = cells.reduce((n, cell) => n + cell.block.cards.length, 0);
  const limit = Math.max(8, Math.ceil(count / 5));
  function measure(scale: number) {
    const gap = 16 * scale;
    let x = 0,
      y = 0,
      rowHeight = 0,
      width = 0,
      slots = 0;
    const sections = cells.map(({ block, group, label, width: w, height: h }, i) => {
      const stepX = w * scale + gap,
        stepY = h * scale + gap;
      const capacity = Math.min(limit, Math.floor((available + gap) / stepX));
      const columns = Math.min(block.cards.length, capacity);
      const rows = Math.ceil(block.cards.length / columns);
      const cardsWidth = columns * stepX - gap;
      const sectionWidth = Math.max(cardsWidth, label);
      // A wrapped group owns its rows. Optional boards start below the main deck.
      if (
        slots &&
        (rows > 1 ||
          slots + block.cards.length > limit ||
          x + sectionWidth > available ||
          !!block.optional !== !!cells[i - 1].block.optional)
      ) {
        y += rowHeight + heading;
        x = slots = rowHeight = 0;
      }
      const left = x + (sectionWidth - cardsWidth) / 2;
      const section = { block, group, columns, left, y, stepX, stepY };
      rowHeight = Math.max(rowHeight, rows * stepY - gap);
      width = Math.max(width, x + sectionWidth);
      x += sectionWidth + gutter;
      slots += rows > 1 ? limit : block.cards.length;
      return section;
    });
    return { sections, width, height: y + rowHeight + heading };
  }

  let low = 0,
    high = 1.65;
  for (let i = 0; i < 16; i++) {
    const scale = (low + high) / 2;
    const layout = measure(scale);
    if (layout.height > height || layout.width > available) high = scale;
    else low = scale;
  }
  if (!low) throw Error('Too many groups to fit on one page. Try another grouping.');
  const layout = measure(low);
  const left = (pageWidth - leftWidth - leftGap - layout.width) / 2;
  const start = top + heading;
  if (leaders) {
    const gap = 16;
    const scale = Math.min(
      leftWidth / Math.max(...leaders.cards.map(c => c.w)),
      (height - heading - gap * (leaders.cards.length - 1)) /
        leaders.cards.reduce((n, c) => n + c.h, 0),
    );
    let y = start;
    for (const card of leaders.cards) {
      card.w *= scale;
      card.h *= scale;
      card.x = left + leftWidth / 2;
      card.y = y + card.h / 2;
      y += card.h + gap;
    }
  }
  for (const section of layout.sections) {
    const { block, group, columns, stepX, stepY } = section;
    if (columns < block.cards.length) group.layout = 'grid';
    for (const [i, card] of block.cards.entries()) {
      card.w *= low;
      card.h *= low;
      card.x = left + leftWidth + leftGap + section.left + ((i % columns) + 0.5) * stepX - 8 * low;
      card.y = start + section.y + (Math.floor(i / columns) + 0.5) * stepY - 8 * low;
    }
  }
}

// Standalone card pools keep their compact columns of folders.
function placePool(page: CanvasPage, blocks: Block[], totals: boolean) {
  const top = 202,
    margin = 44,
    gutter = 24;
  const height = pageHeight - top - margin;
  const cells = blocks.map(block => ({
    ...block,
    width: Math.max(...block.cards.map(c => c.w)),
    height: Math.max(...block.cards.map(c => c.h)),
  }));
  const available = pageWidth - 2 * margin;
  const rowGap = 96; // space for the next row of folder headers
  function fit(rows: 1 | 2) {
    const rowHeight = rows === 1 ? height : (height - rowGap) / 2;
    function measure(scale: number) {
      const columns = cells.map(cell => {
        const gap = 16 * scale;
        const stepX = cell.width * scale + gap,
          stepY = cell.height * scale + gap;
        const capacity = Math.max(1, Math.floor((rowHeight + gap) / stepY + 1e-8));
        const count = Math.ceil(cell.cards.length / capacity);
        const width = Math.max(136, count * stepX - gap);
        const used = Math.ceil(cell.cards.length / count) * stepY - gap;
        return { ...cell, count, stepX, stepY, width, scale, gap, used };
      });
      const width = columns.reduce((n, c) => n + c.width + gutter, -gutter);
      if (rows === 1) return [{ columns, width }];
      // Split between whole folders. Balance their widths in reading order.
      let left = -gutter,
        split = 1,
        best = Infinity;
      for (let i = 0; i < columns.length - 1; i++) {
        left += columns[i].width + gutter;
        const widest = Math.max(left, width - gutter - left);
        if (widest < best) {
          split = i + 1;
          best = widest;
        }
      }
      return [columns.slice(0, split), columns.slice(split)].map(columns => ({
        columns,
        width: columns.reduce((n, c) => n + c.width + gutter, -gutter),
      }));
    }
    let low = 0,
      high = Math.min(1.65, rowHeight / Math.max(...cells.map(c => c.height)));
    for (let i = 0; i < 16; i++) {
      const scale = (low + high) / 2;
      if (measure(scale).some(row => row.width > available)) high = scale;
      else low = scale;
    }
    // The minimum header widths alone can rule out a single row.
    return { scale: low, rows: low > 0 ? measure(low) : [] };
  }
  let layout = fit(1);
  if (blocks.length >= 5) {
    const wrapped = fit(2);
    if (wrapped.scale > layout.scale * 1.1) layout = wrapped;
  }
  if (!layout.rows.length) throw Error('Too many groups to fit on one page. Try another grouping.');
  const heights = layout.rows.map(row => Math.max(...row.columns.map(c => c.used)));
  const extra = (height - (heights[0] + (heights[1] ? heights[1] + rowGap : 0))) / 2;
  Object.assign(page.objects[0], { y: 66 + extra / 2, h: 96, fontSize: 64 });
  let y = top + extra;
  for (const [index, row] of layout.rows.entries()) {
    let left = (pageWidth - row.width) / 2;
    for (const block of row.columns) {
      const { cards, count, stepX, stepY, width, scale, gap } = block;
      const inset = (width - count * stepX) / 2;
      for (const [i, card] of cards.entries()) {
        card.w *= scale;
        card.h *= scale;
        card.x = left + inset + ((i % count) + 0.5) * stepX;
        card.y = y + (Math.floor(i / count) + 0.5) * stepY - gap / 2;
        page.objects.push(card);
      }
      addGroup(
        page,
        block,
        count === 1 ? 'column' : count === cards.length ? 'row' : 'grid',
        totals,
      );
      left += width + gutter;
    }
    y += heights[index] + rowGap;
  }
}

export function canvasFromSections(
  title: string,
  sections: Section[],
  catalog: CardList,
  { sort = 'cost', copies = 'counts', totals = true }: Partial<ImportOptions> = {},
): CanvasDraft {
  const separate = copies === 'separate';
  const count = sections.reduce(
    (total, section) =>
      total +
      (separate
        ? section.entries.reduce((sum, entry) => sum + entry.amount, 0)
        : section.entries.length),
    0,
  );
  if (!count) throw Error('There are no cards to put on this canvas.');
  if (count >= canvasObjectLimit)
    throw Error(
      'Choose fewer cards. One page can hold up to ' + (canvasObjectLimit - 1) + ' cards.',
    );
  const draft = blankCanvas();
  draft.title = title.trim().slice(0, 140).trim() || 'Untitled canvas';
  const page = draft.document.pages[0];
  const featured = new Set<SwuAspect>(),
    all = new Set<SwuAspect>();
  const blocks = sections.flatMap<Block>(({ header, entries, leadersAndBase, optional }) => {
    const cards = entries.map(({ cardId, amount, cardPoolNumber }) => {
      const data = catalog[cardId];
      const standard = data?.variants && selectDefaultVariant(data);
      const variantId =
        standard && data.variants[standard]?.image.front
          ? standard
          : Object.values(data?.variants ?? {}).find(v => v?.image.front)?.variantId;
      if (!data || !variantId) throw Error('No printing available for ' + cardId + '.');
      if (amount > 999) throw Error('The count for ' + data.name + ' exceeds the limit of 999.');
      for (const aspect of data.aspects) {
        all.add(aspect);
        if (leadersAndBase) featured.add(aspect);
      }
      const card = newCard(page, cardId, variantId, catalog);
      card.amount = amount;
      if (cardPoolNumber !== undefined) card.cardPoolNumber = cardPoolNumber;
      card.showAmount = copies === 'counts' && cardPoolNumber === undefined && !leadersAndBase;
      return card;
    });
    if (!leadersAndBase)
      cards.sort((a, b) => {
        const order =
          sort === 'number'
            ? (a.cardPoolNumber ?? Infinity) - (b.cardPoolNumber ?? Infinity)
            : compareCards(a, b, sort, catalog);
        return order || compareCards(a, b, 'name', catalog);
      });
    if (separate && cards.some(card => card.amount > 1)) {
      // Sort by the original quantity before creating individual copies.
      return [
        {
          header,
          leadersAndBase,
          optional,
          cards: cards.flatMap(card =>
            Array.from({ length: card.amount }, (_, i) => ({
              ...card,
              id: i === 0 ? card.id : crypto.randomUUID(),
              amount: 1,
            })),
          ),
        },
      ];
    }
    // Keep a single inclusion switch for each location. Separate the
    // landscape copies so they don't widen every cell in a portrait grid.
    if (optional === 'unused' || optional === 'trash') {
      const landscape = cards.filter(c => c.w > c.h);
      if (landscape.length && landscape.length < cards.length) {
        const kinds = new Set(landscape.map(c => catalog[c.cardId]!.type));
        const label =
          kinds.size > 1 ? 'leaders & bases' : kinds.has('Leader') ? 'leaders' : 'bases';
        return [
          {
            optional,
            header: (optional === 'unused' ? 'Unused ' : 'Trashed ') + label,
            cards: landscape,
          },
          { header, optional, cards: cards.filter(c => c.w <= c.h) },
        ];
      }
    }
    return [{ header, cards, leadersAndBase, optional }];
  });
  const aspects = [...(featured.size ? featured : all)];
  const colors = aspects.filter(a => a !== SwuAspect.HEROISM && a !== SwuAspect.VILLAINY);
  page.background.aspects = colors.length ? colors : aspects;
  if (sections.some(section => section.fromDeck)) placeDeck(page, blocks, totals);
  else placePool(page, blocks, totals);
  return draft;
}

export function rememberSource(page: CanvasPage, source: Omit<CanvasSourceLink, 'sections'>) {
  page.source = {
    ...source,
    sections: page.groups.map(group => ({
      key: group.header,
      groupId: group.id,
      members: [...group.members],
    })),
  };
}
