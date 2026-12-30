import type { UnitDefinition } from '../definition.ts';

export const ts26TribunalGraveOfThe332nd = {
  cardId: 'tribunal--grave-of-the-332nd',
  name: 'Tribunal, Grave of the 332nd',
  kind: 'unit',
  aspects: ['Cunning', 'Vigilance'],
  traits: ['Republic', 'Vehicle', 'Capital Ship'],
  unique: true,
  cost: 10,
  power: 6,
  hp: 8,
  arena: 'space',
  costReductions: [
    {
      condition: {
        kind: 'always',
      },
      amount: {
        kind: 'product',
        left: 2,
        right: {
          kind: 'cards-played-count',
          player: 'self',
        },
      },
    },
  ],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'modify-units',
          filter: {
            otherThan: 'source',
          },
          operation: {
            kind: 'modify',
            power: -2,
            hp: -2,
            duration: 'phase',
          },
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
