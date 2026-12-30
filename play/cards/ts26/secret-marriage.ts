import type { EventDefinition } from '../definition.ts';

export const ts26SecretMarriage = {
  cardId: 'secret-marriage',
  name: 'Secret Marriage',
  kind: 'event',
  aspects: ['Vigilance'],
  traits: ['Plan'],
  cost: 2,
  keywords: ['Plot'],
  effects: [
    {
      kind: 'select-units',
      filter: {
        withoutTrait: 'Vehicle',
      },
      bind: 'selected',
      min: 0,
      max: 2,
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
                token: 'shield',
                count: 1,
              },
            },
          ],
        },
        {
          kind: 'if',
          condition: {
            kind: 'units-at-least',
            filter: {
              controller: 'enemy',
              inGroup: 'selected',
            },
            amount: 1,
          },
          effects: [
            {
              kind: 'draw-cards',
              amount: 1,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
