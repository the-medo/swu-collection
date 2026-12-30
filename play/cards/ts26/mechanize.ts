import type { EventDefinition } from '../definition.ts';

export const ts26Mechanize = {
  cardId: 'mechanize',
  name: 'Mechanize',
  kind: 'event',
  aspects: ['Command'],
  traits: ['Supply'],
  cost: 2,
  effects: [
    {
      kind: 'play-card',
      from: 'discard',
      filter: {
        kind: 'unit',
        withoutTrait: 'Vehicle',
      },
      optional: false,
      bind: 'played',
      effects: [
        {
          kind: 'on-unit',
          target: 'played',
          operation: {
            kind: 'give-token',
            token: 'experience',
            count: 1,
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
