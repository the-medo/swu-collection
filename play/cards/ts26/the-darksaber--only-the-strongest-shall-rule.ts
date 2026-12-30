import type { UpgradeDefinition } from '../definition.ts';

export const ts26TheDarksaberOnlyTheStrongestShallRule = {
  cardId: 'the-darksaber--only-the-strongest-shall-rule',
  name: 'The Darksaber, Only the Strongest Shall Rule',
  kind: 'upgrade',
  aspects: ['Command', 'Aggression', 'Villainy'],
  traits: ['Mandalorian', 'Item', 'Weapon'],
  unique: true,
  cost: 4,
  token: false,
  modifiers: {
    power: 2,
    hp: 2,
  },
  attachTo: 'non-vehicle',
  grants: {
    keywords: ['Sentinel'],
  },
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'if',
          condition: {
            kind: 'numeric-at-least',
            value: {
              kind: 'distinct-unit-keywords',
              filter: {
                controller: 'friendly',
              },
            },
            amount: 4,
          },
          effects: [
            {
              kind: 'on-unit',
              target: 'attached',
              operation: {
                kind: 'ready',
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UpgradeDefinition;
