import type { EventDefinition } from '../definition.ts';

export const ts26RecklessLanding = {
  cardId: 'reckless-landing',
  name: 'Reckless Landing',
  kind: 'event',
  aspects: ['Aggression', 'Cunning'],
  traits: ['Gambit'],
  cost: 2,
  effects: [
    {
      kind: 'play-card',
      from: 'hand',
      filter: {
        kind: 'unit',
      },
      discount: 4,
      optional: false,
      bind: 'landed',
      effects: [
        {
          kind: 'on-unit',
          target: 'landed',
          operation: {
            kind: 'damage',
            amount: 4,
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
