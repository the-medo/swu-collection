import { expect, test } from 'bun:test';
import { cardList } from '../../server/db/lists.ts';
import { SwuSet } from '../../types/enums.ts';
import { indexCardPrintings } from './cardGroupPrintings.ts';
import { getSetCardBatch, getSetCardBatches } from './setCardBatches.ts';

const printings = [...indexCardPrintings(cardList).values()];

test('Prestige finishes have separate identities and names on the same set page', () => {
  const standard = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'standard-prestige');
  const foil = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'foil-prestige');
  const serialized = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'serialized-prestige');

  expect(standard.id).toBe('set:hmw:prestige:standard-prestige');
  expect(foil.id).toBe('set:hmw:prestige:foil-prestige');
  expect(serialized.id).toBe('set:hmw:prestige:serialized-prestige');
  expect(standard.name).toBe('Homeworlds — Prestige · Standard Prestige');
  expect(foil.name).toBe('Homeworlds — Prestige · Foil Prestige');
  expect(standard.printings).toHaveLength(48);
  expect(foil.printings).toHaveLength(48);
  expect(serialized.printings).toHaveLength(48);
  const standardIds = new Set(standard.printings.map(p => p.variant.variantId));
  expect(foil.printings.some(p => standardIds.has(p.variant.variantId))).toBe(false);
});

test('shortcuts, omitted treatments and invalid combinations share the canonical batch ID', () => {
  const showcase = getSetCardBatch(printings, SwuSet.HMW, 'leaders', 'showcase');
  expect(showcase.id).toBe('set:hmw:leaders:showcase');
  expect(showcase.name).toBe('Homeworlds — Showcases · Showcase');
  expect(getSetCardBatch(printings, SwuSet.HMW, 'showcases')).toEqual(showcase);
  const prestige = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'standard-prestige');
  expect(getSetCardBatch(printings, SwuSet.HMW, 'prestige')).toEqual(prestige);
  expect(getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'hyperspace')).toEqual(prestige);
});

test('category and finish distinguish batches even when some variant IDs are shared', () => {
  const all = getSetCardBatch(printings, SwuSet.SOR, 'all', 'standard');
  const leaders = getSetCardBatch(printings, SwuSet.SOR, 'leaders', 'standard');
  const foil = getSetCardBatch(printings, SwuSet.SOR, 'all', 'standard-foil');
  expect(all.id).toBe('set:sor:all:standard');
  expect(leaders.id).toBe('set:sor:leaders:standard');
  expect(foil.id).toBe('set:sor:all:standard-foil');
  expect(all.printings.length).toBeGreaterThan(leaders.printings.length);
  expect(leaders.printings.length).toBeGreaterThan(0);
  expect(leaders.printings.every(p => p.card.type === 'Leader')).toBe(true);
  const standardIds = new Set(all.printings.map(p => p.variant.variantId));
  expect(foil.printings.some(p => standardIds.has(p.variant.variantId))).toBe(true);
});

test('enumeration gives every gallery selection a unique ID, including empty batches', () => {
  expect(getSetCardBatches([], SwuSet.HMW).map(batch => batch.id)).toEqual([
    'set:hmw:all:standard',
    'set:hmw:all:standard-foil',
    'set:hmw:all:hyperspace',
    'set:hmw:all:hyperspace-foil',
    'set:hmw:leaders:standard',
    'set:hmw:leaders:hyperspace',
    'set:hmw:leaders:showcase',
    'set:hmw:prestige:standard-prestige',
    'set:hmw:prestige:foil-prestige',
    'set:hmw:prestige:serialized-prestige',
    'set:hmw:weekly:weekly-play',
    'set:hmw:weekly:weekly-play-foil',
  ]);
  const batches = Object.values(SwuSet).flatMap(set => getSetCardBatches(printings, set));
  expect(batches).toHaveLength(Object.values(SwuSet).length * 12);
  expect(new Set(batches.map(batch => batch.id)).size).toBe(batches.length);
  const empty = batches.find(batch => batch.id === 'set:sor:prestige:standard-prestige')!;
  expect(empty.printings).toEqual([]);
  const sameBatchWithoutCatalog = getSetCardBatch([], SwuSet.HMW, 'prestige');
  expect(sameBatchWithoutCatalog.id).toBe('set:hmw:prestige:standard-prestige');
  expect(sameBatchWithoutCatalog.printings).toEqual([]);
});
