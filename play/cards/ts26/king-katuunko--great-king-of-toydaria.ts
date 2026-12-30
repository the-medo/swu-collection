import type { UnitDefinition } from '../definition.ts';

export const ts26KingKatuunkoGreatKingOfToydaria = {
  cardId: 'king-katuunko--great-king-of-toydaria',
  name: 'King Katuunko, Great King of Toydaria',
  kind: 'unit',
  aspects: ['Vigilance', 'Command'],
  traits: ['Official'],
  unique: true,
  cost: 2,
  power: 2,
  hp: 4,
  arena: 'ground',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'modify-units',
          filter: {},
          operation: {
            kind: 'modify',
            power: 0,
            hp: 0,
            duration: 'phase',
            abilities: {
              restore: 1,
            },
          },
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
