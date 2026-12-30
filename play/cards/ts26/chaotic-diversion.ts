import type { EventDefinition } from '../definition.ts';

export const ts26ChaoticDiversion = {
  cardId: 'chaotic-diversion',
  name: 'Chaotic Diversion',
  kind: 'event',
  aspects: ['Aggression', 'Cunning'],
  traits: ['Tactic', 'Trick'],
  cost: 1,
  effects: [
    {
      kind: 'select-unit',
      filter: {
        controller: 'enemy',
      },
      bind: 'chosen',
      optional: false,
      effects: [
        {
          kind: 'on-unit',
          target: 'chosen',
          operation: {
            kind: 'ready',
          },
          ifYouDo: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'modify',
                power: 0,
                hp: 0,
                duration: 'phase',
                cannotAttackController: true,
              },
            },
          ],
        },
      ],
    },
    {
      kind: 'select-unit',
      filter: {
        controller: 'friendly',
      },
      bind: 'chosen',
      optional: false,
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
  ],
} as const satisfies EventDefinition;
