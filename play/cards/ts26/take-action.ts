import type { EventDefinition } from '../definition.ts';

export const ts26TakeAction = {
  cardId: 'take-action',
  name: 'Take Action',
  kind: 'event',
  aspects: ['Aggression'],
  traits: ['Tactic'],
  cost: 3,
  costReductions: [
    {
      condition: {
        kind: 'always',
      },
      amount: {
        kind: 'unit-count',
        filter: {
          controller: 'friendly',
          leader: true,
        },
      },
    },
  ],
  effects: [
    {
      kind: 'select-unit',
      filter: {},
      bind: 'chosen',
      optional: false,
      effects: [
        {
          kind: 'on-unit',
          target: 'chosen',
          operation: {
            kind: 'damage',
            amount: 3,
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
