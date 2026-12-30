import type { UpgradeDefinition } from '../definition.ts';

export const ts26AbandonedTheOrder = {
  cardId: 'abandoned-the-order',
  name: 'Abandoned the Order',
  kind: 'upgrade',
  aspects: ['Cunning', 'Vigilance'],
  traits: ['Learned'],
  cost: 4,
  token: false,
  modifiers: {
    power: 1,
    hp: 1,
  },
  attachTo: 'unit',
  hostLosesTraits: ['Jedi'],
  grants: {
    restore: 1,
  },
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            nonLeader: true,
          },
          bind: 'chosen',
          optional: true,
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'return-to-hand',
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UpgradeDefinition;
