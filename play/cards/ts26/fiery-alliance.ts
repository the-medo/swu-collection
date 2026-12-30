import type { UpgradeDefinition } from '../definition.ts';

export const ts26FieryAlliance = {
  cardId: 'fiery-alliance',
  name: 'Fiery Alliance',
  kind: 'upgrade',
  aspects: ['Command', 'Aggression'],
  traits: ['Innate'],
  cost: 2,
  token: false,
  modifiers: {
    power: 2,
    hp: 2,
  },
  attachTo: 'unit',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            controller: 'friendly',
            otherThan: 'attached',
          },
          bind: 'chosen',
          optional: true,
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'damage',
                amount: 1,
              },
            },
            {
              kind: 'attack-bound',
              target: 'chosen',
              optional: false,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UpgradeDefinition;
