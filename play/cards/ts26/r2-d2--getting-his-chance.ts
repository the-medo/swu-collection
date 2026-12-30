import type { UnitDefinition } from '../definition.ts';

export const ts26R2D2GettingHisChance = {
  cardId: 'r2-d2--getting-his-chance',
  name: 'R2-D2, Getting His Chance',
  kind: 'unit',
  aspects: ['Aggression', 'Heroism'],
  traits: ['Republic', 'Droid'],
  unique: true,
  cost: 2,
  power: 1,
  hp: 3,
  arena: 'ground',
  raid: 2,
  triggers: [
    {
      id: 'played',
      timing: 'played',
      optional: true,
      effects: [
        {
          kind: 'select-target',
          bases: 'any',
          bind: 'base',
          optional: false,
          effects: [
            {
              kind: 'damage-target',
              target: 'base',
              amount: 2,
            },
            {
              kind: 'draw-cards',
              amount: 1,
              ownerOf: 'base',
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
