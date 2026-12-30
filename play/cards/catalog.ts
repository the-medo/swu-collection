import { createHash } from 'node:crypto';
import type { CardDefinition } from './definition.ts';
import { supportedCards } from './registry.ts';
import { additions } from './release-1.6.ts';
import previewIdentities from './ic27/preview-identities.json';
import { previewDirectorKrennic } from './ic27/director-krennic--architect-of-annihilation.ts';
import type { Aspect } from './definition.ts';
import titles from './catalog-names.json';
import hmwCatalog from './hmw/catalog.json';
import skyCatalog from './sky/catalog.json';
import ic27Catalog from './ic27/catalog.json';
import ic27ReprintAdditions from './ic27/reprint-additions.json';
import release from './release.json';
import earlySetAdditions from './early-set-additions.json';
import earlySetCompletion from './early-set-completion.json';

const officialTitles = {
  ...titles,
  ...Object.fromEntries(hmwCatalog.map(card => [card.cardId, card.title])),
  ...Object.fromEntries(ic27Catalog.map(card => [card.cardId, card.title])),
  beast: 'Beast',
  weakness: 'Weakness',
};
import { ENGINE_VERSION, supportsEngine } from '../engine/release.ts';

export type CatalogData = {
  schema: 1;
  version: string;
  requiredEngine: string;
  cards: readonly CardDefinition[];
  titles: Readonly<Record<string, string>>;
};
export function canonicalJson(value: unknown): string {
  const canonical = (v: any): any =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map(k => [k, canonical(v[k])]),
          )
        : v;
  return JSON.stringify(canonical(value));
}
export function checksum(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
export class CardCatalog {
  readonly data: CatalogData;
  readonly hash: string;
  readonly pin: string;
  readonly #cards: Map<string, CardDefinition>;
  readonly #titles: Set<string>;
  constructor(data: CatalogData) {
    this.data = freeze(structuredClone(data));
    this.hash = checksum(this.data);
    this.pin = `${data.version}@${this.hash}`;
    this.#cards = new Map(this.data.cards.map(c => [c.cardId, c]));
    if (this.#cards.size !== data.cards.length)
      throw new Error('Duplicate Crossfire card definition');
    this.#titles = new Set(Object.values(this.data.titles));
    Object.freeze(this);
  }
  find(id: string) {
    return this.#cards.get(id);
  }
  definition(id: string) {
    const card = this.find(id);
    if (!card) throw new Error(`Unsupported Crossfire card: ${id}`);
    return card;
  }
  title(id: string) {
    return Object.hasOwn(this.data.titles, id) ? this.data.titles[id] : undefined;
  }
  hasTitle(title: string) {
    return this.#titles.has(title);
  }
}
export const bundledCatalog = new CardCatalog({
  schema: 1,
  ...release,
  cards: supportedCards,
  titles: {
    ...officialTitles,
    ...Object.fromEntries(skyCatalog.map(card => [card.cardId, card.title])),
  },
});
// Preserve the exact published preview identities and order for 1.5 journals.
// The current registry exposes only the final canonical IDs.
const added = new Set<string>([...additions, ...skyCatalog].map(c => c.cardId));
const previous = new Map(Object.entries(previewIdentities));
// These leaders first gained their printed unique flag in 1.6. A deployed
// leader must count for checks such as Anakin Skywalker, Small Fry.
const leadersWithoutUniqueIn15 = new Set([
  'ahsoka-tano--trust-in-the-force',
  'aurra-sing--assassin',
  'cad-bane--still-faster-than-you',
  'darth-maul--sith-revealed',
  'dedra-meero--not-wasting-time',
  'director-krennic--amidst-my-achievement',
  'grand-admiral-sloane--holding-the-empire-together',
  'greef-karga--gracious-magistrate',
  'lando-calrissian--full-sabacc',
  'leia-organa--someone-who-loves-you',
  'sabine-wren--galvanized-revolutionary',
  'the-mandalorian--we-can-t-keep-running',
]);
const previousTitles = { ...officialTitles } as Record<string, string>;
for (const card of ic27Catalog) {
  const identity = previous.get(card.cardId);
  if (added.has(card.cardId) || identity) delete previousTitles[card.cardId];
  if (identity) previousTitles[identity.cardId] = identity.title;
}
export const release15Catalog = new CardCatalog({
  schema: 1,
  version: '1.5.0',
  requiredEngine: '1.5.0',
  cards: supportedCards
    .filter(c => !added.has(c.cardId))
    .map(card => {
      if (card.cardId === previewDirectorKrennic.cardId) return previewDirectorKrennic;
      if (leadersWithoutUniqueIn15.has(card.cardId)) {
        const original = { ...card };
        delete original.unique;
        return original;
      }
      const identity = previous.get(card.cardId);
      if (!identity) return card;
      const { cardId, name, aspects, traits } = identity;
      return { ...card, cardId, name, aspects: aspects as Aspect[], traits };
    }),
  titles: previousTitles,
});
if (
  release15Catalog.pin !== '1.5.0@f36112a927f9b5d2a82bafb3c7cdd5797c801e0c83ac9adf0410cbfc3a62761d'
)
  throw new Error('Crossfire 1.5 compatibility catalog changed');

export const DEVELOPMENT_BASELINE_PIN =
  '1.0.0@67e5bbc0f6f9a98c4627628324c6700868425fc99887fc5120bf4778cd6a4a50';
const hmwCardIds = new Set(hmwCatalog.map(card => card.cardId));
const ic27CardIds = new Set(
  ic27Catalog.map(card => previous.get(card.cardId)?.cardId ?? card.cardId),
);
const developmentBaselineCatalog = new CardCatalog({
  schema: 1,
  version: '1.0.0',
  requiredEngine: '1.0.0',
  cards: release15Catalog.data.cards.filter(
    card =>
      !ic27CardIds.has(card.cardId) &&
      !ic27ReprintAdditions.includes(card.cardId) &&
      !earlySetAdditions.includes(card.cardId) &&
      !earlySetCompletion.includes(card.cardId) &&
      !hmwCardIds.has(card.cardId) &&
      card.cardId !== 'beast' &&
      card.cardId !== 'weakness',
  ),
  titles,
});
if (developmentBaselineCatalog.pin !== DEVELOPMENT_BASELINE_PIN)
  throw new Error('Crossfire 1.0 compatibility catalog changed');
const catalogs = new Map<string, CardCatalog>([
  [bundledCatalog.pin, bundledCatalog],
  [release15Catalog.pin, release15Catalog],
  [DEVELOPMENT_BASELINE_PIN, developmentBaselineCatalog],
  ['crossfire-core-125', developmentBaselineCatalog],
]);
export function registerCatalog(catalog: CardCatalog): CardCatalog {
  if (!supportsEngine(catalog.data.requiredEngine))
    throw new Error('Card bundle requires a different engine');
  for (const installed of catalogs.values())
    if (installed.data.version === catalog.data.version && installed.hash !== catalog.hash)
      throw new Error('Card bundle version already has different contents');
  catalogs.set(catalog.pin, catalog);
  if (catalog.pin === DEVELOPMENT_BASELINE_PIN) catalogs.set('crossfire-core-125', catalog);
  return catalog;
}
export type CatalogContext = { versions: { cards: string } };
export function catalogFor(context: CatalogContext): CardCatalog {
  const catalog = catalogs.get(context.versions.cards);
  if (!catalog) throw new Error('Crossfire card bundle is not installed');
  return catalog;
}
export function cardDefinition(context: CatalogContext, id: string): CardDefinition {
  return catalogFor(context).definition(id);
}
export function cardTitle(context: CatalogContext, id: string) {
  return catalogFor(context).title(id);
}
export const baselineVersions = Object.freeze({
  state: 109,
  engine: ENGINE_VERSION,
  cards: bundledCatalog.pin,
  rules: 'swu-8.0',
  format: 'core-practice',
});
export function versionsFor(catalog: CardCatalog) {
  return { ...baselineVersions, cards: catalog.pin };
}
export function compatibleVersions(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as {
    state: number;
    engine: string;
    cards: string;
    rules: string;
    format: string;
  };
  const legacy = v.engine === 'crossfire-0.129.0' && v.cards === 'crossfire-core-125';
  return (
    v.state === 109 &&
    v.rules === baselineVersions.rules &&
    v.format === baselineVersions.format &&
    (legacy || supportsEngine(v.engine)) &&
    catalogs.has(v.cards)
  );
}
export function assertCompatibleVersions(value: unknown): void {
  if (!compatibleVersions(value)) throw new Error('Incompatible Crossfire engine or card bundle');
}
