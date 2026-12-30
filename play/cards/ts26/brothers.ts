import type { EventDefinition } from '../definition.ts';

export const ts26Brothers = {
  cardId: 'brothers',
  name: 'Brothers',
  kind: 'event',
  aspects: ['Command'],
  traits: ['Innate'],
  cost: 3,
  effects: [
    {
      kind: 'select-unit',
      filter: {
        controller: 'friendly',
        unique: true,
      },
      bind: 'first',
      optional: true,
      forAttack: {},
      effects: [
        {
          kind: 'attack-bound',
          target: 'first',
          optional: false,
          preventIncomingCombatDamage: true,
          after: [
            {
              kind: 'select-unit',
              filter: {
                controller: 'friendly',
                unique: true,
                otherThan: 'first',
              },
              bind: 'chosen',
              optional: true,
              forAttack: {},
              effects: [
                {
                  kind: 'attack-bound',
                  target: 'chosen',
                  optional: false,
                  preventIncomingCombatDamage: true,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
