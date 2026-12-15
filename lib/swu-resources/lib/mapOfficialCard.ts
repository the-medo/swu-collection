import { parseHTML } from 'linkedom';
import type { ParsedCardData } from '../types.ts';
import type { Listing, Printing } from './officialApi.ts';
import type { StoredCard } from './processPrintings.ts';

export function cardName(card: Pick<Listing['card'], 'title' | 'subtitle'>) {
  return card.subtitle ? `${card.title}, ${card.subtitle}` : card.title;
}

export function plainText(html?: string | null) {
  if (!html) return '';
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  for (const icon of document.querySelectorAll('[data-icon]')) {
    const name = icon.getAttribute('data-icon')!;
    const cost = /^cost_(\d+)$/.exec(name);
    const label = cost
      ? `${cost[1]} resource${cost[1] === '1' ? '' : 's'}`
      : name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');
    icon.replaceWith(` ${label} `);
  }
  for (const br of document.querySelectorAll('br')) br.replaceWith('\n');
  for (const p of document.querySelectorAll('p,li')) p.append('\n');
  return document.body
    .textContent!.replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ +([.,:;\]])/g, '$1')
    .replace(/\[ +/g, '[')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n');
}

export function mapOfficialCard(
  row: Listing,
  printing: Printing,
  cardId: string,
  cardUid: string[],
  set: ParsedCardData['set'],
  previous?: StoredCard,
): ParsedCardData {
  const { card } = printing;
  const type = card.types[0].name;
  const leader = type === 'Leader';
  const unit = leader || type.includes('Unit');
  const reverse = printing.reverse?.cardImage ? card.reverse : undefined;
  if ((leader || previous?.back) && !printing.reverse?.cardImage) {
    throw new Error(`Missing reverse image for ${cardId}`);
  }
  const notes = card.cardNotes;
  const rules =
    notes && !notes.hasNextPage
      ? notes.docs
          .filter(n => n.noteType === 'ruling')
          .map(n => n.noteTextPlain)
          .filter(Boolean)
          .join('\n')
      : '';
  const aspects = card.aspects.map(a => a.name);
  // The new site collapses double aspects and omits upgrade bonuses.
  const duplicated = previous?.aspects.filter(
    (a, i, all) => all.indexOf(a) !== i && aspects.includes(a),
  );
  for (const aspect of duplicated ?? []) {
    if (aspects.filter(a => a === aspect).length === 1) aspects.push(aspect);
  }
  const rarity = printing.rarity?.name ?? previous?.rarity;
  if (!rarity) throw new Error(`Missing rarity for ${cardId}`);
  const keywords = card.keywords.map(k => k.name);
  if (
    !previous &&
    (aspects.length === 1 || type.includes('Upgrade') || keywords.includes('Piloting'))
  ) {
    console.warn(
      `Review ${cardId} against the printed card for repeated aspects and upgrade bonuses.`,
    );
  }
  return {
    cardId,
    cardUid,
    swuId: printing.legacyId ?? printing.id,
    updatedAt: row.card.updatedAt,
    title: card.title,
    // Older catalog JSON uses both null and omitted subtitles.
    subtitle: card.subtitle || (previous?.subtitle === null ? previous.subtitle : undefined),
    name: cardName(card),
    type,
    artist: printing.artist?.name ?? '',
    cardNo: printing.cardNumber,
    set,
    rarity,
    aspects,
    keywords,
    arenas: card.arenas.map(a => a.name),
    traits: card.traits.map(t => t.name),
    cost: leader
      ? (reverse?.cost ?? card.cost ?? previous?.cost ?? null)
      : type === 'Base' || type.endsWith(' Token')
        ? null
        : (card.cost ?? null),
    hp: unit || type === 'Base' ? (card.hp ?? reverse?.hp ?? previous?.hp ?? null) : null,
    power: unit ? (card.power ?? reverse?.power ?? previous?.power ?? null) : null,
    upgradeHp: card.upgradeHp ?? previous?.upgradeHp ?? null,
    upgradePower: card.upgradePower ?? previous?.upgradePower ?? null,
    text: plainText(card.abilityText_html) || (previous ? previous.text : ''),
    epicAction: plainText(card.auxiliaryText_html) || (previous ? previous.epicAction : ''),
    deployBox: plainText(reverse?.abilityText_html) || previous?.deployBox || null,
    rules: rules || previous?.rules || null,
    front: { horizontal: printing.orientation === 'horizontal', image: printing.cardImage.url },
    back: printing.reverse?.cardImage
      ? {
          horizontal: printing.reverse.orientation === 'horizontal',
          image: printing.reverse.cardImage.url,
          type: reverse?.types?.[0]?.name ?? previous?.back?.type ?? type,
        }
      : null,
  };
}
