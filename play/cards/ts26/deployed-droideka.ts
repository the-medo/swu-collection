import type { UnitDefinition } from '../definition.ts';

export const ts26DeployedDroideka = {
  cardId: 'deployed-droideka',
  name: 'Deployed Droideka',
  kind: 'unit',
  aspects: ['Cunning'],
  traits: ['Separatist', 'Droid'],
  cost: 4,
  power: 4,
  hp: 3,
  arena: 'ground',
  keywords: ['Ambush'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'pay',
          costs: [
            {
              kind: 'resources',
              amount: 2,
            },
          ],
          optional: true,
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
            {
              kind: 'on-unit',
              target: 'source',
              operation: {
                kind: 'give-token',
                token: 'shield',
                count: 1,
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
