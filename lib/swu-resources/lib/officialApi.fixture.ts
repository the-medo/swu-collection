import { SwuAspect, SwuRarity } from '../../../types/enums.ts';
import { type Printing } from './officialApi.ts';

export const id = (n: number) => n.toString(16).padStart(24, '0');
export const sets = {
  sor: { id: id(101), code: 'SOR', name: 'Spark of Rebellion' },
  ash: { id: id(102), code: 'ASH', name: 'Ashes of the Empire' },
  hmw: { id: id(103), code: 'HMW', name: 'Homeworlds' },
  ic27: { id: id(104), code: 'IC27', name: 'Icons 2027 Edition' },
  p26: { id: id(105), code: 'P26', name: '2026 Promo' },
  g26: { id: id(106), code: 'G26', name: '2026 Gift Box' },
};

export function printing(n: number, overrides: Partial<Printing> = {}): Printing {
  return {
    id: id(n),
    legacyId: n,
    legacyUid: '0694894752',
    set: sets.ic27,
    cardNumber: n,
    printingType: { slug: 'standard' },
    variantType: { name: 'Standard' },
    hasFoil: false,
    artist: { name: 'Artist' },
    rarity: { name: SwuRarity.COMMON },
    isDefault: true,
    orientation: 'vertical',
    cardImage: { url: `https://cdn.example.org/${n}.png` },
    reverse: { orientation: 'vertical' },
    card: {
      id: id(222),
      cardUID: '694894752',
      title: 'Test Unit',
      subtitle: null,
      hp: 3,
      power: 2,
      cost: 1,
      types: [{ name: 'Unit' }],
      traits: [],
      arenas: [],
      aspects: [{ name: SwuAspect.CUNNING }],
      keywords: [],
      printings: [{ id: id(n) }],
      abilityText_html: '<div><p><strong>When Played:</strong> Draw a card.</p></div>',
      cardNotes: { docs: [{ noteType: 'ruling', noteTextPlain: 'A ruling.' }], hasNextPage: false },
    },
    ...overrides,
  };
}

export const listing = (p: Printing) => ({
  ...p,
  card: { ...p.card, updatedAt: '2026-12-14T20:01:05.526Z' },
});
