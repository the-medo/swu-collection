import { describe, expect, test } from 'bun:test';
import { SwuSet } from '../../../types/enums.ts';
import { processPrintings } from './processPrintings.ts';
import { printing, sets } from './officialApi.fixture.ts';

describe('official printing selection', () => {
  test('rejects empty or promo-only cards without a known playable set', () => {
    expect(() => processPrintings([], 'test')).toThrow('No published printings');
    expect(() => processPrintings([printing(1, { set: sets.p26 })], 'test')).toThrow(
      'No known playable set',
    );
  });

  test('uses the newest known playable set, including when a promo is listed first', () => {
    const result = processPrintings(
      [
        printing(3, { set: sets.p26 }),
        printing(2, { set: sets.ic27 }),
        printing(1, { set: sets.hmw }),
      ],
      'test',
    );
    expect(result.set).toBe(SwuSet.IC27);
    expect(result.variants[0]).toMatchObject({ set: 'p26', fullSetName: '2026 Promo' });
  });

  test('retains the saved playable set for a promo whose original is unavailable', () => {
    const v = printing(1, { set: sets.p26 });
    const result = processPrintings([v], 'test', { set: SwuSet.HMW, variants: {} });
    expect(result.set).toBe(SwuSet.HMW);
    expect(result.variants).toHaveLength(1);
  });

  test('combines only paired finishes, independent of order', () => {
    const foil = printing(2, {
      cardNumber: 1,
      variantType: { name: 'Standard Foil' },
      hasFoil: true,
    });
    const result = processPrintings([foil, printing(1), printing(3, { set: sets.p26 })], 'test');
    expect(result.variants).toHaveLength(2);
    expect(result.variants[0]).toMatchObject({
      swuId: 1,
      variantName: 'Standard',
      hasFoil: true,
      hasNonfoil: true,
      image: { front: 'https://cdn.example.org/1.png', back: null },
    });
  });

  test('rejects an image collision instead of dropping a printing', () => {
    expect(() => processPrintings([printing(1), printing(2, { cardNumber: 1 })], 'test')).toThrow(
      'Duplicate printing',
    );
  });
});
