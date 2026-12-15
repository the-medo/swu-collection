import { z } from 'zod';
import { SwuArena, SwuAspect, SwuRarity } from '../../../types/enums.ts';
import { setArray } from '../set-info.ts';
import type { OfficialRequest } from './fetchWithRetry.ts';

const api = 'https://back.starwarsunlimited.com/api/card-database';
const id = z.string().regex(/^[0-9a-f]{24}$/);
const uid = z.string().regex(/^\d+$/).nullish();
const named = z.object({ name: z.string().min(1) });
const stat = z.number().int().nullish();
const cardRef = z.object({
  id,
  cardUID: uid,
  title: z.string().min(1),
  subtitle: z.string().nullish(),
});
const setRef = z.object({ id, code: z.string().regex(/^[a-z0-9]+$/i), name: z.string().min(1) });
const listing = z.object({
  id,
  legacyId: z.number().int().positive().nullish(),
  legacyUid: uid,
  set: setRef,
  card: cardRef.extend({ updatedAt: z.string().min(1) }),
});
const page = z.object({
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  totalDocs: z.number().int().nonnegative(),
  docs: z.array(listing),
});
const pages = z.object({ leaders: page, bases: page, other: page });
const groups = ['leaders', 'bases', 'other'] as const;
const face = z.object({
  types: z.array(named).optional(),
  power: stat,
  hp: stat,
  cost: stat,
  abilityText_html: z.string().nullish(),
  abilityTextOriginalHtml: z.string().nullish(),
  auxiliaryText_html: z.string().nullish(),
  auxiliaryTextOriginalHtml: z.string().nullish(),
});
const image = z.object({ url: z.url({ protocol: /^https$/ }) });
const orientation = z.enum(['horizontal', 'vertical']);
const printingSchema = listing.extend({
  isDefault: z.boolean(),
  cardNumber: z.number().int().nonnegative(),
  printingType: z.object({ slug: z.string().min(1) }),
  variantType: named,
  hasFoil: z.boolean(),
  artist: named.nullish(),
  rarity: z.object({ name: z.enum(SwuRarity) }).nullish(),
  orientation,
  cardImage: image,
  reverse: z.object({ orientation: orientation.nullish(), cardImage: image.nullish() }).nullish(),
  card: cardRef.extend({
    ...face.shape,
    types: z.array(named).min(1),
    reverse: face.nullish(),
    upgradePower: stat,
    upgradeHp: stat,
    aspects: z.array(z.object({ name: z.enum(SwuAspect) })),
    arenas: z.array(z.object({ name: z.enum(SwuArena) })),
    traits: z.array(named),
    keywords: z.array(named),
    printings: z.array(z.object({ id })),
    cardNotes: z
      .object({
        hasNextPage: z.boolean(),
        docs: z.array(z.object({ noteType: z.string(), noteTextPlain: z.string().nullish() })),
      })
      .nullish(),
  }),
});
export type Printing = z.infer<typeof printingSchema>;
export type Listing = z.infer<typeof listing>;

// The filters endpoint has labels and opaque IDs, but no codes or legacy IDs.
const auxiliarySets: [string, number | undefined, string][] = [
  ['c24', 13, '2024 Convention Exclusive'],
  ['j24', 28, '2024 Judge Program'],
  ['j25', 33, '2025 Judge Program'],
  ['p25', 38, '2025 Promo'],
  ['gg', 43, 'Gamegenic'],
  ['jtlwp', 48, 'Jump to Lightspeed Weekly Play'],
  ['lofwp', 58, 'Legends of the Force Weekly Play'],
  ['c25', 63, '2025 Convention Exclusive'],
  ['secwp', 78, 'Secrets of Power Weekly Play'],
  ['p26', 83, '2026 Promo'],
  ['g25', 88, '2025 Gift Box'],
  ['lawwp', 98, 'A Lawless Time Weekly Play'],
  ['ashwp', 113, 'Ashes of the Empire Weekly Play'],
  ['mv26', 118, 'The Mandalorian and Grogu Movie Promo'],
  ['c26', 123, '2026 Convention Exclusive'],
  ['hmwwp', 133, 'Homeworlds Weekly Play'],
  ['cst', 138, 'Costco Exclusive'],
  ['g26', undefined, '2026 Gift Box'],
];
const setLabels: Record<string, string> = { ash: 'Ashes of the Empire', ts26: '2026 Twin Suns' };
const filters = z.object({ sets: z.array(z.object({ id, label: z.string() })) });

export async function resolveSets(expansions: string[], request: OfficialRequest) {
  const aliases = new Map<string, string>();
  for (const { code, expansionId, name } of setArray) {
    aliases.set(code, setLabels[code] ?? name);
    if (expansionId) aliases.set(String(expansionId), setLabels[code] ?? name);
  }
  for (const [code, legacyId, label] of auxiliarySets) {
    aliases.set(code, label);
    if (legacyId) aliases.set(String(legacyId), label);
  }
  const sets = expansions.every(e => id.safeParse(e).success)
    ? []
    : filters.parse(await (await request(`${api}/filters?locale=en`)).json()).sets;
  return [
    ...new Set(
      expansions.map(e => {
        if (id.safeParse(e).success) return e;
        const matches = sets.filter(s => s.label === (aliases.get(e.toLowerCase()) ?? e));
        if (matches.length !== 1)
          throw new Error(`Unknown or ambiguous expansion: ${e}. Use its official set ID.`);
        return matches[0].id;
      }),
    ),
  ];
}

function listUrl(setId: string, page: number, template?: string) {
  if (template)
    return template.replaceAll('{expansionId}', setId).replaceAll('{page}', String(page));
  const query = new URLSearchParams({
    locale: 'en',
    page: String(page),
    sort: '-set._order',
    limit: '24',
    'filters[sets][0]': setId,
    'filters[printingType]': 'all',
    'filterMethods[aspects]': 'and',
  });
  return `${api}/cards?${query}`;
}

// Keep lightweight references only. One page of fully populated cards can exceed 3 MB.
export async function listCards(
  setIds: string[],
  request: OfficialRequest,
  options: { template?: string; maxCards?: number } = {},
) {
  const cards = new Map<string, Listing[]>();
  for (const setId of setIds) {
    const seen = new Set<string>();
    let totals: Record<string, number> | undefined;
    const counts = { leaders: 0, bases: 0, other: 0 };
    let last = 1;
    for (let n = 1; n <= last; n++) {
      const data = pages.parse(await (await request(listUrl(setId, n, options.template))).json());
      totals ??= Object.fromEntries(groups.map(group => [group, data[group].totalDocs]));
      const pageCount = Math.max(...groups.map(group => data[group].totalPages));
      if (n > 1 && last !== pageCount) throw new Error(`Page count changed for ${setId}`);
      last = pageCount;
      if (!last) throw new Error(`No printings for ${setId}`);
      for (const group of groups) {
        const result = data[group];
        if (result.page !== n || result.totalDocs !== totals[group])
          throw new Error(`Inconsistent ${group} page ${n}`);
        counts[group] += result.docs.length;
        if (
          (n <= result.totalPages && result.docs.length === 0) ||
          counts[group] > result.totalDocs
        ) {
          throw new Error(`Incomplete ${group} page ${n} for ${setId}`);
        }
        for (const row of result.docs) {
          if (row.set.id !== setId || seen.has(row.id))
            throw new Error(`Unexpected or repeated printing ${row.id} on page ${n}`);
          seen.add(row.id);
          const entries = cards.get(row.card.id) ?? [];
          entries.push(row);
          cards.set(row.card.id, entries);
          if (options.maxCards && cards.size >= options.maxCards) return cards;
        }
      }
    }
    if (!seen.size || groups.some(g => counts[g] !== totals?.[g])) {
      throw new Error(`Incomplete printing list for ${setId} (${seen.size} records)`);
    }
  }
  return cards;
}

export async function getPrintings(rows: Listing[], request: OfficialRequest) {
  // List records have no artist and only note IDs. Detail includes all related
  // printing IDs, including other sets. Each ID is requested once per card.
  const listed = new Map(rows.map(row => [row.id, row]));
  const ids = new Set(listed.keys());
  const printings: Printing[] = [];
  for (const printingId of ids) {
    const response = await request(`${api}/card-printing/${printingId}?locale=en&cardLocale=en`);
    const printing = printingSchema.parse(await response.json());
    const row = listed.get(printingId);
    if (
      printing.id !== printingId ||
      printing.card.id !== rows[0].card.id ||
      (row && (row.set.id !== printing.set.id || row.set.code !== printing.set.code))
    ) {
      throw new Error(`Mismatched detail for printing ${printingId}`);
    }
    if (!printings.length) for (const related of printing.card.printings) ids.add(related.id);
    printings.push(printing);
  }
  return printings;
}
