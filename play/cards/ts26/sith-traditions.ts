import type { UpgradeDefinition } from '../definition.ts';

export const ts26SithTraditions = {
  cardId: 'sith-traditions',
  name: 'Sith Traditions',
  kind: 'upgrade',
  aspects: ['Command', 'Villainy'],
  traits: ['Sith', 'Learned'],
  cost: 2,
  token: false,
  modifiers: {
    power: 1,
    hp: 1,
  },
  attachTo: 'non-vehicle',
  grants: {
    triggers: [
      {
        id: 'attack',
        timing: 'attack',
        effects: [
          {
            kind: 'on-unit',
            target: 'source',
            operation: {
              kind: 'give-token',
              token: 'experience',
              count: 1,
            },
          },
        ],
      },
      {
        id: 'defeated',
        timing: 'defeated',
        effects: [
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
                  token: 'experience',
                  count: 1,
                },
              },
            ],
          },
        ],
      },
    ],
  },
} as const satisfies UpgradeDefinition;
