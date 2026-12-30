import type { UnitDefinition } from '../definition.ts';

export const ts26ObiWanKenobiSteadfastKnight = {
  cardId: 'obi-wan-kenobi--steadfast-knight',
  name: 'Obi-Wan Kenobi, Steadfast Knight',
  kind: 'unit',
  aspects: ['Vigilance', 'Heroism'],
  traits: ['Force', 'Jedi', 'Republic'],
  unique: true,
  cost: 3,
  power: 4,
  hp: 4,
  arena: 'ground',
  auras: [
    {
      id: 'allies',
      filter: {
        controller: 'friendly',
        otherThan: 'source',
        trait: 'Republic',
      },
      abilities: {
        restore: 1,
      },
    },
  ],
} as const satisfies UnitDefinition;
