import type { EventDefinition } from '../definition.ts';

export const ts26Fervor = {
  cardId: 'fervor',
  name: 'Fervor',
  kind: 'event',
  aspects: ['Aggression'],
  traits: ['Innate'],
  cost: 5,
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
            kind: 'ready',
          },
        },
      ],
    },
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
