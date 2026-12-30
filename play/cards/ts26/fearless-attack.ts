import type { EventDefinition } from '../definition.ts';

export const ts26FearlessAttack = {
  cardId: 'fearless-attack',
  name: 'Fearless Attack',
  kind: 'event',
  aspects: ['Heroism'],
  traits: ['Tactic'],
  cost: 4,
  effects: [
    {
      kind: 'select-unit',
      filter: {
        controller: 'friendly',
      },
      bind: 'chosen',
      optional: false,
      forAttack: {},
      effects: [
        {
          kind: 'attack-bound',
          target: 'chosen',
          optional: false,
          powerBonus: {
            kind: 'unit-count',
            filter: {
              controller: 'enemy',
            },
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
