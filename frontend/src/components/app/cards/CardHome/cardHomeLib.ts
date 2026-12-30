import type { CardList } from '../../../../../../lib/swu-resources/types.ts';
import { setArraySorted, setInfo } from '../../../../../../lib/swu-resources/set-info.ts';
import { SwuRarity, SwuSet } from '../../../../../../types/enums.ts';
import { indexCardPrintings } from '../../../../../../shared/lib/cardGroupPrintings.ts';
import {
  getSetPrintings,
  setGalleryShortcut,
  type SetGalleryShortcut,
} from '../../../../../../shared/lib/setCardBatches.ts';

// Fixed artwork. ASH and older picks were chosen once using stored Cardmarket prices.
const featuredCardSelections: Record<SwuSet, readonly string[] | null> = {
  [SwuSet.SKY]: null, // Use the first available previews until artwork is selected.
  [SwuSet.IC27]: [
    'i-ve-got-a-bad-feeling',
    'jar-jar-binks--bumbling-representative',
    'luke-skywalker--overplaying-his-hand',
  ],
  [SwuSet.HMW]: [
    'nightbrother--maul-s-gauntlet',
    'sando-aqua-monster',
    'emperor-palpatine--consolidating-power',
  ],
  [SwuSet.TS26]: [
    'darth-sidious--under-a-cloak-of-darkness',
    'obi-wan-kenobi--steadfast-knight',
    'fives--i-have-proof-',
  ],
  [SwuSet.IBH]: ['rogue-squadron-speeder', 'blizzard-one--veers-at-the-helm', 'rampaging-wampa'],
  [SwuSet.ASH]: [
    'chimaera--a-frightening-reality',
    'pre-vizsla--strong-willed-ruler',
    'ninth-sister--hulking-inquisitor',
  ],
  [SwuSet.LAW]: ['single-reactor-ignition', 'rey--skywalker', 'the-stranger--no-survivors'],
  [SwuSet.SEC]: [
    'darth-nihilus--lord-of-hunger',
    'queen-amidala--championing-her-people',
    'lightmaker--i-have-an-idea',
  ],
  [SwuSet.LOF]: [
    'anakin-skywalker--champion-of-mortis',
    'constructed-lightsaber',
    'the-legacy-run--doomed-debris',
  ],
  [SwuSet.JTL]: [
    'stolen-at-hauler',
    'darth-vader--scourge-of-squadrons',
    'devastator--hunting-the-rebellion',
  ],
  [SwuSet.TWI]: [
    'cad-bane--hostage-taker',
    'darth-maul--revenge-at-last',
    'ki-adi-mundi--composed-and-confident',
  ],
  [SwuSet.SHD]: ['the-darksaber', 'krayt-dragon', 'poe-dameron--quick-to-improvise'],
  [SwuSet.SOR]: [
    'luke-skywalker--jedi-knight',
    'darth-vader--commanding-the-first-legion',
    'boba-fett--disintegrator',
  ],
};

export function getCardHomeSets(cards: CardList) {
  const printings = [...indexCardPrintings(cards).values()];
  return setArraySorted.flatMap(code => {
    const all = getSetPrintings(printings, code, 'all');
    if (!all.length) return [];
    const leaders = getSetPrintings(printings, code, 'leaders');
    // Use Standard artwork for these supplemental sets.
    const artworkPrintings =
      code === SwuSet.TS26 || code === SwuSet.IBH || code === SwuSet.IC27
        ? all
        : getSetPrintings(printings, code, 'all', 'hyperspace').filter(
            p => p.card.rarity === SwuRarity.LEGENDARY,
          );
    const featured =
      featuredCardSelections[code]?.flatMap(id =>
        artworkPrintings.filter(p => p.card.cardId === id),
      ) ?? all.slice(0, 3);
    return [
      {
        code,
        info: setInfo[code],
        leaders,
        featured,
        counts: Object.fromEntries(
          setGalleryShortcut.options.map(category => [
            category,
            getSetPrintings(printings, code, category).length,
          ]),
        ) as Record<SetGalleryShortcut, number>,
      },
    ];
  });
}
