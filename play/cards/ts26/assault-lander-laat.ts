import type { UnitDefinition } from '../definition.ts';

export const ts26AssaultLanderLaat = {
  cardId: 'assault-lander-laat',
  name: 'Assault Lander LAAT',
  kind: 'unit',
  aspects: ['Command', 'Aggression'],
  traits: ['Republic', 'Vehicle', 'Transport'],
  cost: 4,
  power: 3,
  hp: 5,
  arena: 'ground',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'create-unit',
          cardId: 'clone-trooper',
          count: 2,
        },
      ],
    },
    {
      id: 'regroup-start',
      timing: 'regroup-start',
      effects: [
        {
          kind: 'on-unit',
          target: 'source',
          operation: {
            kind: 'damage',
            amount: 4,
          },
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
