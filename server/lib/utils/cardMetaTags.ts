import { setInfo } from '../../../lib/swu-resources/set-info.ts';
import type { CardList, CardVariant } from '../../../lib/swu-resources/types.ts';
import {
  getFeaturedArtistPrintings,
  isArtistShowcaseVariant,
} from '../../../shared/lib/artists.ts';
import {
  indexCardPrintings,
  resolveCardGroupPrintings,
} from '../../../shared/lib/cardGroupPrintings.ts';
import { getSetCardBatch, setGallerySearchSchema } from '../../../shared/lib/setCardBatches.ts';
import { isUuid } from '../../../shared/lib/zod/uuid.ts';
import { artistParamsSchema } from '../../../types/Artist.ts';
import { SwuSet } from '../../../types/enums.ts';
import { getArtistShowcase } from '../artists/showcase.ts';
import { cardGroupService } from '../card-groups/service.ts';
import { getMergedCardList, getOfficialCardList } from '../cards/cardListProvider.ts';
import { selectDefaultVariant } from '../cards/selectDefaultVariant.ts';
import { type PageMetadata, thumbnail } from './htmlTemplate.ts';

function cardImage(variant?: CardVariant) {
  const key = variant?.image.front;
  return key
    ? `https://images.swubase.com/cards/${key.split('/').map(encodeURIComponent).join('/')}`
    : thumbnail('card-list');
}

// The catalog provider replaces its merged object when active previews change.
const indexes = new WeakMap<CardList, ReturnType<typeof indexCardPrintings>>();
async function printings() {
  const cards = await getMergedCardList();
  let index = indexes.get(cards);
  if (!index) {
    index = indexCardPrintings(cards);
    indexes.set(cards, index);
  }
  return index;
}

export async function getCardDetailMetaTags(
  id: string,
  search: URLSearchParams,
): Promise<PageMetadata | null> {
  // Official detail links also work before the database-backed preview cache has loaded.
  const card = getOfficialCardList()[id] ?? (await getMergedCardList())[id];
  if (!card || card.cardId !== id) return null;
  const requested = search.get('cardVariantId')?.trim();
  const selected =
    requested && Object.hasOwn(card.variants, requested) ? card.variants[requested] : undefined;
  const variant = selected ?? card.variants[selectDefaultVariant(card) ?? ''];
  const name = card.name;
  const details = [
    card.type,
    card.aspects.join(', '),
    card.cost != null && `Cost ${card.cost}`,
    card.power != null && `Power ${card.power}`,
    card.hp != null && `HP ${card.hp}`,
    card.traits.join(', '),
    card.keywords.join(', '),
  ].filter(Boolean);
  return {
    path: `/cards/detail/${encodeURIComponent(id)}${selected ? '?cardVariantId=' + encodeURIComponent(selected.variantId) : ''}`,
    title: selected
      ? `${name} | ${selected.variantName} · ${selected.set.toUpperCase()} #${selected.cardNo}`
      : name,
    description: `${name} | ${details.join(' · ')}`,
    image: cardImage(variant),
  };
}

export async function getSetMetaTags(
  code: string,
  search: URLSearchParams,
): Promise<PageMetadata | null> {
  const set = Object.values(SwuSet).find(item => item === code);
  if (!set) return null;
  const { csCategory, csVariant } = setGallerySearchSchema.parse(Object.fromEntries(search));
  const batch = getSetCardBatch([...(await printings()).values()], set, csCategory, csVariant);
  const isDefault = batch.category === 'all' && batch.variant === 'standard';
  const query = isDefault ? '' : `?csCategory=${batch.category}&csVariant=${batch.variant}`;
  const name =
    batch.variant === 'showcase' ? `${setInfo[set].name} — Showcase Leaders` : batch.name;
  return {
    path: `/cards/sets/${set}${query}`,
    title: isDefault ? `${setInfo[set].name} (${set.toUpperCase()}) | Card Gallery` : name,
    description: `Browse ${name} in Star Wars: Unlimited. Explore the artwork, card details and price history.`,
    image: cardImage(batch.printings[0]?.variant),
  };
}

export async function getGroupMetaTags(
  id: string,
  search: URLSearchParams,
  promos = false,
): Promise<PageMetadata | null> {
  if (!isUuid(id)) return null;
  const group = await cardGroupService.getPublished(id);
  if (!group) return null;
  const [first] = resolveCardGroupPrintings(await printings(), group.variantIds);
  const foil = !promos && search.get('cgFinish') === 'foil';
  return {
    path: promos
      ? `/cards/promos?promoGroup=${group.id}`
      : `/cards/groups/${group.id}${foil ? '?cgFinish=foil' : ''}`,
    title: `${group.title} | ${foil ? 'Foil ' : ''}Card Gallery`,
    description:
      group.description.trim() ||
      `Explore the Star Wars: Unlimited cards, artwork and prices in ${group.title}.`,
    image: cardImage(first?.variant),
  };
}

export async function getArtistMetaTags(
  id: string,
  search: URLSearchParams,
): Promise<PageMetadata | null> {
  // The artist route keeps an extra layer of escaping around %, ? and #.
  const params = artistParamsSchema.safeParse({
    artistKey: id.replace(/%(25|3F|23)/gi, decodeURIComponent),
  });
  if (!params.success) return null;
  const showcase = await getArtistShowcase(params.data.artistKey);
  if (!showcase) return null;
  const { key, name, biography } = showcase.identity;
  const gallery = showcase.printings.filter(({ variant }) => isArtistShowcaseVariant(variant));
  const artwork = search.get('artistArtwork');
  const selected =
    artwork &&
    gallery.find(({ card, variant }) => `${card.cardId}:${variant.variantId}` === artwork);
  const featured = selected || getFeaturedArtistPrintings(gallery, 1)[0] || showcase.printings[0];
  const slug = encodeURIComponent(key.replace(/[%?#]/g, encodeURIComponent));
  return {
    path: `/artists/${slug}${selected ? '?artistArtwork=' + encodeURIComponent(artwork) : ''}`,
    title: selected ? `${selected.card.name} by ${name}` : `${name} | Card Artist`,
    description: biography?.trim() || `Explore Star Wars: Unlimited cards illustrated by ${name}.`,
    image: cardImage(featured?.variant),
    type: 'profile',
  };
}
