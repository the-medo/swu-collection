import type { EventDefinition } from '../definition.ts';

export const ts26Encircle = {
  cardId: 'encircle',
  name: 'Encircle',
  kind: 'event',
  aspects: ['Command'],
  traits: ['Tactic'],
  cost: 5,
  costReductions: [
    {
      condition: {
        kind: 'always',
      },
      amount: {
        kind: 'unit-count',
        filter: {
          controller: 'friendly',
        },
      },
    },
  ],
  effects: [
    {
      kind: 'select-unit',
      filter: {
        controller: 'friendly',
      },
      bind: 'guard',
      optional: false,
      effects: [
        {
          kind: 'select-unit',
          filter: {
            nonLeader: true,
            controller: 'enemy',
            sameArenaAs: 'guard',
            otherThan: 'guard',
          },
          bind: 'captive',
          optional: false,
          effects: [
            {
              kind: 'capture-unit',
              guard: 'guard',
              target: 'captive',
            },
          ],
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
