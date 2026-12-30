import type { EventDefinition } from '../definition.ts';

export const ts26RemoveTheChip = {
  cardId: 'remove-the-chip',
  name: 'Remove the Chip',
  kind: 'event',
  aspects: ['Aggression'],
  traits: ['Modification'],
  cost: 2,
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
            amount: 2,
          },
        },
        {
          kind: 'if',
          condition: {
            kind: 'unit-matches',
            target: 'chosen',
            filter: {
              trait: 'Clone',
            },
          },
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
      ],
    },
  ],
} as const satisfies EventDefinition;
