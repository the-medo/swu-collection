import { parseHTML } from 'linkedom';
import type { ParsedCardData } from '../types.ts';
import type { Listing, Printing } from './officialApi.ts';
import type { StoredCard } from './processPrintings.ts';

export function cardName(card: Pick<Listing['card'], 'title' | 'subtitle'>) {
  return card.subtitle ? `${card.title}, ${card.subtitle}` : card.title;
}

export function plainText(html?: string | null, originalHtml?: string | null) {
  if (!html) return '';
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const icons = document.querySelectorAll('[data-icon]');
  // On HMW 104 and 231 the migrated label and old alt text both say Cunning.
  // Only the original image filename identifies the printed unique symbol.
  const originals = originalHtml?.includes('icon_unique')
    ? parseHTML(originalHtml).document.querySelectorAll('img')
    : [];
  icons.forEach((icon, index) => {
    const name = icon.getAttribute('data-icon')!;
    const src = originals.length === icons.length ? originals[index].getAttribute('src') : null;
    if (name === 'unique' || (src && /(?:^|\/)icon_unique[_.]/.test(src))) {
      icon.replaceWith(' <uq> ');
      return;
    }
    const cost = /^cost_(\d+)$/.exec(name);
    const label = cost
      ? `${cost[1]} resource${cost[1] === '1' ? '' : 's'}`
      : name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');
    icon.replaceWith(` ${label} `);
  });
  document.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  document.querySelectorAll('p,li').forEach(p => p.append('\n'));
  return document.body
    .textContent!.replace(/[ \t\u00a0]+/g, ' ')
    .replace(/- <uq>/g, '-<uq>')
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
  // Some records omit even a single printed aspect (e.g. HMW 226).
  const missing = previous?.aspects.filter(a => !aspects.includes(a));
  if (missing?.length) {
    console.warn(
      `Official data for ${cardId} omits ${missing.join(', ')}. Check the printed card.`,
    );
    if (!aspects.length) aspects.push(...missing);
  }
  // The new site also collapses double aspects and omits upgrade bonuses.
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
    (aspects.length <= 1 || type.includes('Upgrade') || keywords.includes('Piloting'))
  ) {
    console.warn(
      `Review ${cardId} against the printed card for missing or repeated aspects and upgrade bonuses.`,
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
    text:
      plainText(card.abilityText_html, card.abilityTextOriginalHtml) ||
      (previous ? previous.text : ''),
    epicAction:
      plainText(card.auxiliaryText_html, card.auxiliaryTextOriginalHtml) ||
      (previous ? previous.epicAction : ''),
    deployBox:
      plainText(reverse?.abilityText_html, reverse?.abilityTextOriginalHtml) ||
      previous?.deployBox ||
      null,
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
