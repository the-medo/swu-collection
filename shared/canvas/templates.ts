import type { CardList } from '../../lib/swu-resources/types.ts';
import { blankCanvas, defaultLayout, type CanvasPage, type CanvasCard } from '../types/canvas.ts';
import { SwuAspect } from '../../types/enums.ts';
import { canvasSections, canvasFromSections, type CanvasSource } from './import.ts';
import { copyPage } from './copy.ts';
import { newLabel } from './editing.ts';

export const templates = {
  sideboard: 'Sideboard guide',
  hand: 'Keep or mulligan?',
  breakdown: 'Deck breakdown',
  combo: 'Combo explanation',
};
export type Template = keyof typeof templates;
type Deck = Extract<CanvasSource, { kind: 'deck' }>;
const sample: Deck = {
  kind: 'deck',
  title: 'Sabine Wren',
  leaders: ['sabine-wren--galvanized-revolutionary'],
  base: 'energy-conversion-lab',
  cards: [
    'green-squadron-a-wing',
    'wing-leader',
    'battlefield-marine',
    'fleet-lieutenant',
    'open-fire',
    'poe-dameron--quick-to-improvise',
    'fallen-lightsaber',
    'precision-fire',
    'waylay',
    'resupply',
  ].map((cardId, i) => ({ cardId, board: i < 7 ? 1 : 2, quantity: i < 7 ? 3 : 2 })),
};

function caption(page: CanvasPage, text: string, y: number, note = false) {
  page.objects.push({
    ...newLabel(page, note ? 'note' : 'text'),
    text,
    y,
    x: 960,
    w: 1360,
    h: note ? 135 : 88,
    fontSize: 36,
  });
}

export function sideboardBalance(page: CanvasPage) {
  function count(header: string) {
    const group = page.groups.find(g => g.header === header);
    return (
      group &&
      page.objects.reduce(
        (sum, c) => sum + (c.kind === 'card' && group.members.includes(c.id) ? c.amount : 0),
        0,
      )
    );
  }
  const added = count('In'),
    removed = count('Out');
  if (added !== undefined && removed !== undefined) return { added, removed };
}

// All four presets produce ordinary editable objects. Never include a
// maybeboard or notes, even when building a lesson from a real deck.
export function templateDraft(template: Template, catalog: CardList, deck?: Deck) {
  const source = deck ?? sample;
  const sections = canvasSections(source, catalog, template === 'breakdown' ? 'type' : 'none');
  if (template === 'breakdown')
    return canvasFromSections(
      source.title,
      sections.filter(s => s.optional !== 'maybeboard'),
      catalog,
    );
  const main = sections.find(s => !s.leadersAndBase && !s.optional)?.entries ?? [];
  const side = sections.find(s => s.optional === 'sideboard')?.entries ?? [];
  const draft = blankCanvas();
  draft.title = templates[template] + (deck ? ' · ' + deck.title : '');
  draft.title = draft.title.slice(0, 140).trim();
  const page = draft.document.pages[0];
  const featured = source.leaders
    .concat(source.base ?? [])
    .flatMap(id => catalog[id]?.aspects ?? []);
  page.background.aspects = featured.length
    ? [...new Set(featured)]
    : [SwuAspect.COMMAND, SwuAspect.VIGILANCE];
  function cards(entries: typeof main, n: number) {
    if (entries.length < n) throw Error('This template needs more cards in the deck or sideboard.');
    const picked = entries.slice(0, n);
    const cards = canvasFromSections(
      'Cards',
      [{ header: '', entries: picked }],
      catalog,
    ).document.pages[0].objects.filter(o => o.kind === 'card');
    return picked.map(
      entry =>
        cards.splice(
          cards.findIndex(c => c.cardId === entry.cardId),
          1,
        )[0],
    );
  }
  function row(
    target: CanvasPage,
    header: string,
    items: CanvasCard[],
    x: number,
    y: number,
    w: number,
    counts = false,
  ) {
    target.groups.push({
      ...defaultLayout,
      id: crypto.randomUUID(),
      header,
      layout: 'row',
      showTotal: counts,
      members: items.map(c => c.id),
    });
    items.forEach((card, i) =>
      target.objects.push({
        ...card,
        x: x + (i - (items.length - 1) / 2) * (w + 26),
        y,
        w,
        h: (w * 259) / 186,
        showAmount: counts,
        amount: counts ? card.amount : 1,
        rotation: 0,
      }),
    );
  }
  if (template === 'sideboard') {
    if (!main.length || !side.length)
      throw Error('Choose a deck with main deck and sideboard cards.');
    const incoming = cards(side, Math.min(3, side.length)),
      outgoing = cards(main, Math.min(3, main.length));
    const total = Math.min(
      ...[incoming, outgoing].map(list => list.reduce((sum, c) => sum + c.amount, 0)),
    );
    function take(list: CanvasCard[]) {
      let left = total;
      return list.slice(0, total).map((card, i, items) => {
        const amount = Math.min(card.amount, left - (items.length - i - 1));
        left -= amount;
        return { ...card, amount };
      });
    }
    caption(page, 'Matchup • Name the opposing leader and base', 260);
    row(page, 'In', take(incoming), 500, 575, 252, true);
    row(page, 'Out', take(outgoing), 1420, 575, 252, true);
    caption(page, 'Game plan • What changes after sideboarding?', 913, true);
  } else if (template === 'hand') {
    const hand = [];
    for (let i = 0; i < 6 && hand.length < 6; i++)
      for (const entry of main)
        if (entry.amount > i && hand.length < 6) hand.push({ ...entry, amount: 1 });
    const six = cards(hand, 6);
    row(page, 'Opening hand', six, 960, 546, 250);
    page.groups[0].layout = 'fan';
    for (const [i, c] of page.objects.slice(1).entries())
      if (c.kind === 'card') {
        c.rotation = (i - 2.5) * 7;
        c.y += Math.pow(i - 2.5, 2) * 16;
        c.x = 960 + (i - 2.5) * 230;
      }
    caption(page, 'Which two cards would you resource?', 942);
    const answer = copyPage(page);
    const picks = answer.objects.filter(c => c.kind === 'card');
    answer.objects = answer.objects.slice(0, 1);
    const title = answer.objects[0];
    if (title.kind === 'headline') {
      title.mode = 'custom';
      title.text = 'Keep • Opening plan';
    }
    answer.groups = [];
    row(answer, 'Keep', picks.slice(0, 4), 645, 520, 250);
    row(answer, 'Resources', picks.slice(4), 1540, 520, 250);
    caption(
      answer,
      deck
        ? 'Explain your first play and why you kept this hand.'
        : 'Play the A-wing first, then give it two experience tokens with Wing Leader.',
      904,
      true,
    );
    draft.document.type = 'presentation';
    draft.document.pages.push(answer);
  } else {
    const pair = cards(main, 2);
    row(page, 'Setup', [pair[0]], 502, 527, 350);
    row(page, 'Payoff', [pair[1]], 1418, 527, 350);
    page.objects.push({
      id: crypto.randomUUID(),
      kind: 'arrow',
      color: '#ffdd85',
      stroke: 14,
      start: { targetId: pair[0].id, x: 0.5, y: 0 },
      end: { targetId: pair[1].id, x: -0.5, y: 0 },
    });
    caption(
      page,
      deck
        ? 'Explain how these cards work together.'
        : 'Play Green Squadron A-Wing, then use Wing Leader to give it two experience tokens.',
      920,
      true,
    );
  }
  return draft;
}
