import type { EventDefinition } from '../definition.ts';

export const ts26VanquishTheLegion = {
  cardId: 'vanquish-the-legion',
  name: 'Vanquish the Legion',
  kind: 'event',
  aspects: ['Vigilance'],
  traits: ['Tactic'],
  cost: 4,
  effects: [
    {
      kind: 'modify-units',
      filter: {
        controller: 'enemy',
        arena: 'ground',
      },
      operation: {
        kind: 'modify',
        power: -2,
        hp: -2,
        duration: 'phase',
      },
    },
  ],
} as const satisfies EventDefinition;
