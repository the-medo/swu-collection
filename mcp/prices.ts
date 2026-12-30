import { z } from 'zod';
import { and, inArray } from 'drizzle-orm';
import type { Database } from '../server/lib/creators/types.ts';
import { cardStandardVariant } from '../server/db/schema/card_standard_variant.ts';
import { cardVariantPrice as price } from '../server/db/schema/card_variant_price.ts';
import { selectDefaultVariant } from '../server/lib/cards/selectDefaultVariant.ts';
import { getPrintingFinishes } from '../shared/lib/cardPrintingFinishes.ts';
import { cardPriceSourceInfo } from '../types/CardPrices.ts';
import { logicalId, readSnapshot } from './data.ts';
import { getOfficialCard } from './cards.ts';
import { deckRevision } from './decks.ts';
import { snapshot } from './deck-writing.ts';
import { holdings, inventoryFields, requirements } from './inventory.ts';
import { defineTool, readOnly } from './tools/definition.ts';
import { ToolFailure } from './tools/results.ts';

const source = z.enum(['cardmarket', 'tcgplayer']);
const line = z.strictObject({
  cardId: logicalId,
  variantId: logicalId.optional(),
  finish: z.enum(['normal', 'foil']).optional(),
});
const options = {
  sources: z.array(source).min(1).max(2).default(['cardmarket', 'tcgplayer']),
  metric: z.enum(['headline', 'low', 'trend', 'average7', 'market']).default('headline'),
  conversion: z
    .strictObject({
      currency: z.enum(['USD', 'EUR']),
      usdPerEur: z.number().min(0.01).max(100),
      date: z.iso.date(),
    })
    .optional()
    .describe('Optional caller-supplied dated EUR/USD rate. Never fetch a rate during pricing.'),
};
const quotesInput = z.strictObject({
  ...options,
  cards: z
    .array(z.union([logicalId, line]))
    .min(1)
    .max(50),
});
type QuoteInput = z.infer<typeof quotesInput>;
type Request = z.infer<typeof line> & { quantity: number };
type Source = z.infer<typeof source>;
const estimateInput = z
  .strictObject({
    ...options,
    ...inventoryFields,
    deckId: z.guid(),
    includeLeadersAndBase: z.boolean().default(false),
    missingOnly: z.boolean().default(false),
    printings: z.array(line).max(100).default([]),
  })
  .refine(
    input => !input.collectionIds || input.missingOnly,
    'Collection selection requires missingOnly.',
  );

function priceData(text: string | null) {
  if (!text) return {};
  try {
    const data: unknown = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data))
      return data as Record<string, unknown>;
  } catch {
    /* A broken secondary metric does not invent a quote. */
  }
  return {};
}
const fields = {
  cardmarket: {
    low: 'fromPrice',
    trend: 'priceTrend',
    average7: 'averagePrice7Days',
    headline: 'fromPrice',
    market: null,
  },
  tcgplayer: {
    low: 'lowPrice',
    market: 'marketPrice',
    headline: 'market or provider fallback',
    trend: null,
    average7: null,
  },
};
const round = (n: number) => Math.round(n * 100) / 100;
function convert(value: number | null, source: Source, conversion: QuoteInput['conversion']) {
  if (!conversion || value === null) return null;
  const usd = source === 'tcgplayer',
    toUsd = conversion.currency === 'USD';
  return round(
    usd === toUsd ? value : usd ? value / conversion.usdPerEur : value * conversion.usdPerEur,
  );
}

async function quotes(tx: Database, requests: Request[], input: Omit<QuoteInput, 'cards'>) {
  const sources = [...new Set(input.sources)];
  for (const s of sources)
    if (!cardPriceSourceInfo[s].enabled) throw new ToolFailure('Price source unavailable.', 400);
  const cardIds = requests.map(c => c.cardId);
  const standards = cardIds.length
    ? await tx
        .select()
        .from(cardStandardVariant)
        .where(inArray(cardStandardVariant.cardId, cardIds))
    : [];
  const standard = new Map(standards.map(s => [s.cardId, s.variantId]));
  const resolved = requests.map(request => {
    const card = getOfficialCard(request.cardId);
    const variantId =
      request.variantId ??
      (standard.get(request.cardId) || (card && selectDefaultVariant(card))) ??
      null;
    const variant =
      card && variantId && Object.hasOwn(card.variants, variantId)
        ? card.variants[variantId]
        : undefined;
    return {
      request,
      variantId,
      variant,
      finishes: variant ? getPrintingFinishes(variant, card?.variants) : [],
    };
  });
  const variantIds = resolved.flatMap(r => (r.variant ? [r.variant.variantId] : []));
  const rows = variantIds.length
    ? await tx
        .select({
          cardId: price.cardId,
          variantId: price.variantId,
          source: price.sourceType,
          price: price.price,
          data: price.data,
          updatedAt: price.updatedAt,
        })
        .from(price)
        .where(
          and(
            inArray(price.cardId, cardIds),
            inArray(price.variantId, variantIds),
            inArray(price.sourceType, sources),
          ),
        )
    : [];
  const byPrinting = new Map(rows.map(r => [JSON.stringify([r.cardId, r.variantId, r.source]), r]));
  const now = Date.now();
  return sources.map(source => {
    const metric = fields[source][input.metric];
    const lines = resolved.map(({ request, variantId, variant, finishes }) => {
      const { cardId, quantity, finish } = request;
      const row = byPrinting.get(JSON.stringify([cardId, variantId, source]));
      const data = priceData(row?.data ?? null);
      const subtype =
        source === 'tcgplayer'
          ? String(data.subTypeName ?? '')
              .trim()
              .toLowerCase()
          : '';
      // Per-card storage holds a single legacy headline. It is not the batch
      // feed, and shared Cardmarket products do not preserve finish evidence.
      const observed =
        subtype === 'normal' || subtype === 'foil'
          ? subtype
          : finishes.length === 1
            ? finishes[0]
            : null;
      const raw = input.metric === 'headline' ? row?.price : metric ? data[metric] : undefined;
      const value = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : NaN;
      const missing = !variant
        ? 'unknown_printing'
        : !metric
          ? 'unsupported_metric'
          : finish && !finishes.includes(finish)
            ? 'unsupported_finish'
            : !row
              ? 'no_quote'
              : (finish && observed !== finish) || (observed && !finishes.includes(observed))
                ? 'finish_unverified'
                : !Number.isFinite(value) || value <= 0
                  ? 'missing_price'
                  : null;
      const unit = missing ? null : round(value),
        total = unit === null ? null : round(unit * quantity);
      const age = row?.updatedAt
        ? Math.max(0, Math.floor((now - row.updatedAt.getTime()) / 86400000))
        : null;
      return {
        cardId,
        variantId,
        printing: variant?.variantName ?? null,
        requestedFinish: finish ?? null,
        observedFinish: observed ?? null,
        quantity,
        unit,
        total,
        convertedTotal: convert(total, source, input.conversion),
        observedAt: row?.updatedAt?.toISOString() ?? null,
        ageDays: age,
        stale: age === null ? null : age >= 7,
        missing,
      };
    });
    const copies = lines.reduce((n, l) => n + l.quantity, 0);
    const pricedCopies = lines.reduce((n, l) => n + (l.unit !== null ? l.quantity : 0), 0);
    const subtotal =
      pricedCopies || !copies ? round(lines.reduce((n, l) => n + (l.total ?? 0), 0)) : null;
    return {
      source,
      metric,
      currency: source === 'cardmarket' ? 'EUR' : 'USD',
      lines,
      copies,
      pricedCopies,
      missingCopies: copies - pricedCopies,
      subtotal,
      complete: copies === pricedCopies,
      convertedSubtotal: convert(subtotal, source, input.conversion),
    };
  });
}
const policy =
  'Stored observations only. Headlines may have unrecorded finishes. Zero or missing quotes are unpriced. Stale means at least seven days old. No condition, language or shipping adjustments.';
export function createPriceTools(db: Database) {
  return [
    defineTool({
      name: 'get_card_prices',
      description:
        'Look up stored Cardmarket and TCGplayer quotes for logical card IDs or exact printings. Pass finish for strict finish matching. Reports missing prices, observation dates, currency and source metrics.',
      inputSchema: quotesInput,
      annotations: readOnly,
      scopes: ['prices:read'],
      execute: input =>
        readSnapshot(db, async tx => ({
          policy,
          conversion: input.conversion,
          quotes: await quotes(
            tx,
            input.cards.map(c => ({ ...(typeof c === 'string' ? { cardId: c } : c), quantity: 1 })),
            input,
          ),
        })),
      count: data => data.quotes[0]?.lines.length ?? 0,
    }),
    defineTool({
      name: 'estimate_deck_cost',
      description:
        'Estimate an accessible normal deck or version. Defaults to standard printing headline prices for main plus sideboard, excluding leaders/base as in deck pricing. Request missingOnly for inventory deficits, or specify individual printings. Each currency has a separate priced subtotal and coverage.',
      inputSchema: estimateInput,
      annotations: readOnly,
      scopes: ['prices:read', 'decks:read'],
      additionalScopes: input => (input.missingOnly ? ['collections:read'] : []),
      execute: (input, ctx) =>
        readSnapshot(db, async tx => {
          const deck = await snapshot(tx, ctx.actor.userId, input.deckId);
          const demand = requirements(deck, input);
          const owned = input.missingOnly
            ? await holdings(tx, ctx.actor.userId, input.collectionIds, [...demand.keys()])
            : new Map<string, number>();
          const overrides = new Map(input.printings.map(p => [p.cardId, p]));
          if (
            overrides.size !== input.printings.length ||
            input.printings.some(p => !demand.has(p.cardId))
          )
            throw new ToolFailure('Choose at most one printing per required logical card.');
          const rows = [...demand]
            .map(([cardId, q]) => ({
              ...overrides.get(cardId),
              cardId,
              quantity: Math.max(0, q - (owned.get(cardId) ?? 0)),
            }))
            .filter(c => c.quantity > 0);
          return {
            reference: deck.reference,
            revision: deckRevision(deck),
            boards: input.boards,
            includeLeadersAndBase: input.includeLeadersAndBase,
            missingOnly: input.missingOnly,
            policy,
            conversion: input.conversion,
            quotes: await quotes(tx, rows, input),
          };
        }),
      count: data => data.quotes[0]?.lines.length ?? 0,
    }),
  ] as const;
}
