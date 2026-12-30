import type { EventDefinition } from '../definition.ts';

export const ts26TakeCover = {
  cardId: 'take-cover',
  name: 'Take Cover',
  kind: 'event',
  aspects: ['Vigilance'],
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
          kind: 'distribute',
          filter: {
            sameAs: 'chosen',
          },
          benefit: 'heal',
          amount: 3,
          bind: 'healed',
          effects: [],
        },
        {
          kind: 'on-unit',
          target: 'chosen',
          operation: {
            kind: 'give-token',
            token: 'shield',
            count: 1,
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
