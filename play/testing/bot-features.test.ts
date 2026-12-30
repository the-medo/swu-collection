import { expect, test } from 'bun:test';
import { bundledCatalog } from '../cards/catalog.ts';
import type { UnitDefinition } from '../cards/definition.ts';
import { CARD_SCHEMA, CARD_WIDTH, columns, extractCardFeatures } from '../bot/nn/card-features.ts';
import { sha } from '../bot/eval/storage.ts';

test('Crossfire 1.6 static features have a pinned order and deterministic finite values', () => {
  expect(bundledCatalog.data.cards).toHaveLength(2592);
  expect(CARD_SCHEMA).toBe('crossfire-ast-v1');
  expect(CARD_WIDTH).toBe(208);
  expect(sha(JSON.stringify(columns))).toBe(
    '8c84e50779c2789788a4563fc06138758eb68fec90bf307f33ca2c79be421351',
  );
  const rows = bundledCatalog.data.cards.map(card => {
    const row = extractCardFeatures(card);
    expect(row.length === CARD_WIDTH && row.every(Number.isFinite)).toBeTrue();
    expect(row).toEqual(extractCardFeatures(structuredClone(card)));
    return Buffer.from(row.buffer);
  });
  expect(sha(Buffer.concat(rows))).toBe(
    '247a3e71997c8bb4ceae41aa1bbdb8799b3b850f71175858ae36b9d2973a37ce',
  );
});

test('novel mechanics, conditional targeting and magnitude survive a change of identity', () => {
  const card: UnitDefinition = {
    kind: 'unit',
    cardId: 'unprinted',
    name: 'Unprinted',
    traits: ['Unknown trait'],
    aspects: ['Command'],
    cost: 3,
    power: 4,
    hp: 3,
    arena: 'space',
    keywords: ['Grit'],
    raid: 2,
    triggers: [
      {
        id: 'a',
        timing: 'attack',
        effects: [
          {
            kind: 'select-unit',
            optional: true,
            filter: { controller: 'enemy', trait: 'Jedi' },
            bind: 'selected',
            effects: [
              { kind: 'on-unit', target: 'selected', operation: { kind: 'damage', amount: 3 } },
            ],
          },
        ],
      },
    ],
  };
  const features = extractCardFeatures(card);
  expect(features).toEqual(
    extractCardFeatures({ ...card, cardId: 'any-new-card', name: 'New name' }),
  );
  expect(features).not.toEqual(extractCardFeatures({ ...card, raid: 1 }));
  for (const key of [
    'Grit',
    'Raid',
    'on:attack',
    'enemy',
    'traitFilter',
    'optional',
    'filters',
    'damage',
  ])
    expect(features[columns.indexOf(key)]).toBeGreaterThan(0);
  expect(features[columns.indexOf('damageAmount')]).toBeCloseTo(0.6);
  expect(features[columns.indexOf('RaidAmount')]).toBeCloseTo(0.4);
});
