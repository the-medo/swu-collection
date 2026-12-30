import type { EventDefinition } from '../definition.ts';

export const ts26BackedByBlackSun = {
  cardId: 'backed-by-black-sun',
  name: 'Backed by Black Sun',
  kind: 'event',
  aspects: ['Aggression'],
  traits: ['Supply'],
  cost: 3,
  effects: [
    {
      kind: 'select-unit',
      filter: {
        controller: 'enemy',
      },
      bind: 'chosen',
      optional: false,
      effects: [
        {
          kind: 'on-unit',
          target: 'chosen',
          operation: {
            kind: 'damage',
            amount: 1,
          },
        },
      ],
    },
    {
      kind: 'select-unit',
      filter: {},
      bind: 'chosen',
      optional: true,
      effects: [
        {
          kind: 'on-unit',
          target: 'chosen',
          operation: {
            kind: 'damage',
            amount: {
              kind: 'unit-count',
              filter: {
                controller: 'enemy',
                damaged: true,
              },
            },
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
