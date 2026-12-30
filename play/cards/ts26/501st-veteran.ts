import type { UnitDefinition } from '../definition.ts';

export const ts26501stVeteran = {
  cardId: '501st-veteran',
  name: '501st Veteran',
  kind: 'unit',
  aspects: ['Vigilance', 'Aggression'],
  traits: ['Republic', 'Clone', 'Trooper'],
  cost: 2,
  power: 0,
  hp: 4,
  arena: 'ground',
  keywords: ['Grit'],
  raid: 1,
  constant: [
    {
      condition: {
        kind: 'unit-matches',
        target: 'source',
        filter: {
          damaged: false,
        },
      },
      abilities: {
        keywords: ['Sentinel'],
      },
    },
  ],
} as const satisfies UnitDefinition;
