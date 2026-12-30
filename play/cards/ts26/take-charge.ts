import type { EventDefinition } from '../definition.ts';

export const ts26TakeCharge = {
  cardId: 'take-charge',
  name: 'Take Charge',
  kind: 'event',
  aspects: ['Command'],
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
      kind: 'select-units',
      filter: {},
      bind: 'selected',
      min: 0,
      max: 3,
      effects: [
        {
          kind: 'each-unit',
          filter: { inGroup: 'selected' },
          bind: 'chosen',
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
      ],
    },
  ],
} as const satisfies EventDefinition;
