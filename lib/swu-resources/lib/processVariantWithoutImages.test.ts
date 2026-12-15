import { SwuSet } from '../../../types/enums.ts';
import { describe, expect, test } from 'bun:test';
import { getFoilBasedOnVariantAndSet } from '../../../frontend/src/components/app/collections/CollectionInput/collectionInputLib.ts';
import { printing, sets } from './officialApi.fixture.ts';
import { processPrintings } from './processPrintings.ts';
import { processVariantWithoutImages } from './processVariantWithoutImages.ts';

describe('official foil printing names', () => {
  test('separately numbered IC27 foils remain selectable with the correct collection default', () => {
    const { variants } = processPrintings(
      [
        printing(67648, { cardNumber: 343, variantType: { name: 'Hyperspace' } }),
        printing(68538, {
          cardNumber: 521,
          variantType: { name: 'Hyperspace Foil' },
          hasFoil: true,
        }),
      ],
      'grogu--irresistible',
    );
    expect(variants.map(v => v.variantName)).toEqual(['Hyperspace', 'Hyperspace Foil']);
    expect(getFoilBasedOnVariantAndSet(variants[0], true)).toBe(false);
    expect(getFoilBasedOnVariantAndSet(variants[1], false)).toBe(true);
    expect(variants[1].variantId).toBe('grogu--irresistible-521-icons-2027-edition');
  });

  test('early sets still combine foil and nonfoil printings with shared numbering', () => {
    const { variants } = processPrintings(
      [
        printing(1, { set: sets.sor, cardNumber: 300, variantType: { name: 'Hyperspace' } }),
        printing(2, {
          set: sets.sor,
          cardNumber: 300,
          variantType: { name: 'Hyperspace Foil' },
          hasFoil: true,
        }),
      ],
      'test',
    );
    expect(variants).toHaveLength(1);
    expect(variants[0]).toMatchObject({
      variantName: 'Hyperspace',
      swuId: 1,
      hasFoil: true,
      hasNonfoil: true,
    });
  });

  test('preserves legacy weekly set codes, names and saved IDs when metadata changes', () => {
    const p = printing(1, {
      set: { ...sets.ash, code: 'JTLWP', name: 'Jump to Lightspeed Weekly Play' },
    });
    const old = {
      ...processVariantWithoutImages(p, 'test'),
      variantId: 'saved-id',
      variantName: 'OP Promo',
      set: 'jtlw' as SwuSet,
    };
    expect(processVariantWithoutImages(p, 'test', [old])).toMatchObject({
      variantId: 'saved-id',
      set: 'jtlw',
      variantName: 'OP Promo',
    });
  });
});

test('resolves a shared legacy promo ID by exact treatment and rejects unknown treatments', () => {
  const p = printing(17027, { set: sets.sor, cardNumber: 2, variantType: { name: 'SS Champion' } });
  const base = processVariantWithoutImages(p, 'test');
  const champion = { ...base, variantId: 'saved-champion' };
  const finalist = { ...base, variantId: 'saved-finalist', variantName: 'SS Finalist' };
  expect(processVariantWithoutImages(p, 'test', [finalist, champion]).variantId).toBe(
    'saved-champion',
  );
  const result = processPrintings(
    [p, { ...p, id: 'other', variantType: { name: 'SS Finalist' } }],
    'test',
    { set: SwuSet.SOR, variants: { 'saved-finalist': finalist, 'saved-champion': champion } },
  );
  expect(result.variants.map(v => v.variantId)).toEqual(['saved-champion', 'saved-finalist']);
  p.variantType.name = 'Unidentified';
  expect(() => processVariantWithoutImages(p, 'test', [finalist, champion])).toThrow('Ambiguous');
});
