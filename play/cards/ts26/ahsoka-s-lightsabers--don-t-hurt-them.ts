import type { UpgradeDefinition } from '../definition.ts';

export const ts26AhsokaSLightsabersDonTHurtThem = {
  cardId: 'ahsoka-s-lightsabers--don-t-hurt-them',
  name: "Ahsoka's Lightsabers, Don't Hurt Them",
  kind: 'upgrade',
  aspects: ['Cunning', 'Vigilance', 'Heroism'],
  traits: ['Item', 'Weapon', 'Lightsaber'],
  unique: true,
  cost: 4,
  token: false,
  modifiers: {
    power: 2,
    hp: 3,
  },
  attachTo: 'non-vehicle',
  grants: {
    triggers: [
      {
        id: 'attack',
        timing: 'attack',
        effects: [
          {
            kind: 'select-unit',
            filter: {
              controller: 'enemy',
            },
            bind: 'chosen',
            optional: true,
            effects: [
              {
                kind: 'on-unit',
                target: 'chosen',
                operation: {
                  kind: 'give-token',
                  token: 'shield',
                  count: 1,
                },
                ifYouDo: [
                  {
                    kind: 'next-play',
                    filter: {
                      kind: 'event',
                    },
                    discount: 2,
                  },
                ],
              },
            ],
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
              controller: 'enemy',
            },
            bind: 'chosen',
            optional: true,
            effects: [
              {
                kind: 'on-unit',
                target: 'chosen',
                operation: {
                  kind: 'give-token',
                  token: 'shield',
                  count: 1,
                },
                ifYouDo: [
                  {
                    kind: 'next-play',
                    filter: {
                      kind: 'event',
                    },
                    discount: 2,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
} as const satisfies UpgradeDefinition;
