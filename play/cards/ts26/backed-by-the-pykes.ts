import type { EventDefinition } from '../definition.ts';

export const ts26BackedByThePykes = {
  cardId: 'backed-by-the-pykes',
  name: 'Backed by the Pykes',
  kind: 'event',
  aspects: ['Command'],
  traits: ['Supply'],
  cost: 3,
  effects: [
    {
      kind: 'select-unit',
      filter: {
        controller: 'friendly',
      },
      bind: 'chosen',
      optional: false,
      effects: [
        {
          kind: 'on-unit',
          target: 'chosen',
          operation: {
            kind: 'give-token',
            token: 'experience',
            count: 1,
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
              kind: 'unit-sum',
              filter: {
                controller: 'friendly',
              },
              stat: 'upgrades',
              cardId: 'experience',
            },
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
