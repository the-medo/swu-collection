import type { EventDefinition } from '../definition.ts';

export const ts26EvadeArrest = {
  cardId: 'evade-arrest',
  name: 'Evade Arrest',
  kind: 'event',
  aspects: ['Cunning'],
  traits: ['Trick'],
  cost: 3,
  effects: [
    {
      kind: 'select-units',
      filter: {
        unique: false,
      },
      bind: 'selected',
      min: 0,
      effects: [
        {
          kind: 'exhaust-group',
          group: 'selected',
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
