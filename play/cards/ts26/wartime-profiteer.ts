import type { UnitDefinition } from '../definition.ts';

export const ts26WartimeProfiteer = {
  cardId: 'wartime-profiteer',
  name: 'Wartime Profiteer',
  kind: 'unit',
  aspects: ['Cunning'],
  traits: ['Underworld'],
  cost: 2,
  power: 3,
  hp: 3,
  arena: 'ground',
  triggers: [
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'select-resources',
          player: 'enemy',
          chooser: 'owner',
          exhausted: 'any',
          min: 0,
          max: 1,
          operation: 'ready',
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
