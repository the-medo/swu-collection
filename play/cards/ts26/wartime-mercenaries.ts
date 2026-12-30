import type { UnitDefinition } from '../definition.ts';

export const ts26WartimeMercenaries = {
  cardId: 'wartime-mercenaries',
  name: 'Wartime Mercenaries',
  kind: 'unit',
  aspects: ['Command'],
  traits: ['Trooper'],
  cost: 4,
  power: 5,
  hp: 5,
  arena: 'ground',
  triggers: [
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'select-unit',
          filter: {},
          bind: 'chosen',
          optional: true,
          chooser: 'enemy',
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              creatorOf: 'enemy-base',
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
} as const satisfies UnitDefinition;
