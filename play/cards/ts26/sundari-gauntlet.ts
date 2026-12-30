import type { UnitDefinition } from '../definition.ts';

export const ts26SundariGauntlet = {
  cardId: 'sundari-gauntlet',
  name: 'Sundari Gauntlet',
  kind: 'unit',
  aspects: ['Command', 'Aggression'],
  traits: ['Mandalorian', 'Vehicle', 'Transport'],
  cost: 5,
  power: 6,
  hp: 5,
  arena: 'space',
  keywords: ['Sentinel'],
  triggers: [
    {
      id: 'attacked',
      timing: 'attacked',
      effects: [
        {
          kind: 'damage-own-base',
          amount: 1,
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
