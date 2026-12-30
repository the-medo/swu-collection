import type { EventDefinition } from '../definition.ts';

export const ts26TakeAim = {
  cardId: 'take-aim',
  name: 'Take Aim',
  kind: 'event',
  aspects: ['Cunning'],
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
      filter: {
        controller: 'friendly',
      },
      bind: 'chosen',
      optional: false,
      forAttack: {
        abilities: {
          keywords: ['Saboteur'],
        },
      },
      effects: [
        {
          kind: 'attack-bound',
          target: 'chosen',
          optional: false,
          powerBonus: 2,
          abilities: {
            keywords: ['Saboteur'],
          },
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
