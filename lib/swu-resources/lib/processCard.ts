import { mkdir, rename, writeFile } from 'fs/promises';
import { join } from 'path';
import type { CardList } from '../types.ts';
import { mergeParsedCardAndVariants } from './mergeParsedCardAndVariants.ts';
import { transformToId } from './transformToId.ts';
import { processPrintings } from './processPrintings.ts';
import { downloadAndTransformVariantImages } from './downloadAndTransformVariantImages.ts';
import { cardName, mapOfficialCard } from './mapOfficialCard.ts';
import { cardUids, mergeCardData } from './mergeCardData.ts';
import { getPrintings, type Listing } from './officialApi.ts';
import type { OfficialRequest } from './fetchWithRetry.ts';

const uidKey = (uid: string) => uid.padStart(10, '0');

function aliases(rows: { legacyUid?: string | null; card: { cardUID?: string | null } }[]) {
  // A logical card UID can lose leading zeros. Keep both that lookup and the
  // original ten-digit spelling, including every printing's distinct legacy UID.
  return [
    ...new Set(
      rows
        .flatMap(row => [row.legacyUid, row.card.cardUID])
        .flatMap(uid => (uid ? [uidKey(uid), uid] : [])),
    ),
  ];
}

export function createCardProcessor(catalog: CardList, output: string, request: OfficialRequest) {
  const byUid = new Map<string, string>();
  const byPrinting = new Map<number | string, string>();
  const claimed = new Set<string>();
  for (const card of Object.values(catalog)) {
    if (!card) continue;
    for (const uid of cardUids(card.cardUid)) {
      const owner = byUid.get(uidKey(uid));
      if (owner && owner !== card.cardId) throw new Error(`Conflicting catalog UID ${uid}`);
      byUid.set(uidKey(uid), card.cardId);
    }
    for (const v of Object.values(card.variants)) if (v) byPrinting.set(v.swuId, card.cardId);
  }

  return async function processCard(rows: Listing[], skipExisting: boolean) {
    const row = rows[0];
    const slug = transformToId(cardName(row.card));
    const owners = new Set<string>();
    for (const item of rows) {
      const owner = byPrinting.get(item.legacyId ?? item.id);
      if (owner) owners.add(owner);
    }
    for (const uid of aliases(rows)) {
      const owner = byUid.get(uidKey(uid));
      if (owner) owners.add(owner);
    }
    if (catalog[slug]) owners.add(slug);
    const cardId = [...owners][0] ?? slug;
    if (owners.size > 1 || !/^[a-z0-9-]+$/.test(cardId) || claimed.has(cardId)) {
      throw new Error(`Ambiguous card identity ${slug} (${[...owners].join(', ')})`);
    }
    claimed.add(cardId);
    const completed = join(output, 'cards', cardId + '.json');
    if (skipExisting && (await Bun.file(completed).exists())) {
      console.log(`Skipping completed card ${cardId}`);
      return;
    }
    const printings = await getPrintings(rows, request);
    const uids = aliases([...rows, ...printings]);
    if (!uids.length) throw new Error(`Missing card UID for ${cardId}`);
    for (const uid of uids) {
      const owner = byUid.get(uidKey(uid));
      if (owner && owner !== cardId) throw new Error(`UID ${uid} already belongs to ${owner}`);
    }
    for (const p of printings) {
      const owner = byPrinting.get(p.legacyId ?? p.id);
      if (owner && owner !== cardId)
        throw new Error(`Printing ${p.id} already belongs to ${owner}`);
    }
    const previous = catalog[cardId];
    if (
      previous &&
      cardUids(previous.cardUid).length &&
      !uids.some(uid => byUid.get(uidKey(uid)) === cardId) &&
      !printings.some(p => byPrinting.get(p.legacyId ?? p.id) === cardId)
    ) {
      throw new Error(`Only the name matches existing card ${cardId}. Review the conflicting IDs.`);
    }
    const { variants, set } = processPrintings(printings, cardId, previous);
    const newest = printings.filter(p => p.set.code.toLowerCase() === set);
    const primary =
      newest.find(p => p.isDefault) ??
      newest.find(p => ['standard', 'reprint'].includes(p.printingType.slug)) ??
      printings.find(p => p.isDefault) ??
      newest[0] ??
      printings[0];
    const parsed = mapOfficialCard(row, primary, cardId, uids, set, previous);
    const staged = mergeParsedCardAndVariants(variants, parsed);
    // Validate the same merge the publishing step will perform before writing images.
    mergeCardData(staged, previous);
    const dir = join(output, 'parsed', set);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, cardId + '.json'), JSON.stringify(parsed, null, 2));
    for (const variant of staged.variants) {
      await downloadAndTransformVariantImages(
        variant,
        output,
        request,
        previous?.variants[variant.variantId],
      );
    }
    await mkdir(join(output, 'cards'), { recursive: true });
    await writeFile(completed + '.tmp', JSON.stringify(staged, null, 2));
    await rename(completed + '.tmp', completed);
    for (const uid of uids) byUid.set(uidKey(uid), cardId);
    for (const p of printings) byPrinting.set(p.legacyId ?? p.id, cardId);
    console.log(`Staged ${cardId} with ${variants.length} variants`);
  };
}
