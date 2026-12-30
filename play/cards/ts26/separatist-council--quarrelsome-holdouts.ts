import type { UnitDefinition } from '../definition.ts';

export const ts26SeparatistCouncilQuarrelsomeHoldouts = {
  cardId: 'separatist-council--quarrelsome-holdouts',
  name: 'Separatist Council, Quarrelsome Holdouts',
  kind: 'unit',
  aspects: ['Command', 'Villainy'],
  traits: ['Separatist', 'Official'],
  unique: true,
  cost: 4,
  power: 2,
  hp: 6,
  arena: 'ground',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'create',
              effects: [
                {
                  kind: 'create-unit',
                  cardId: 'battle-droid',
                  count: 1,
                },
              ],
            },
            {
              id: 'experience',
              effects: [
                {
                  kind: 'select-unit',
                  filter: {
                    name: 'Battle Droid',
                    token: true,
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
                        count: 2,
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'create',
              effects: [
                {
                  kind: 'create-unit',
                  cardId: 'battle-droid',
                  count: 1,
                },
              ],
            },
            {
              id: 'experience',
              effects: [
                {
                  kind: 'select-unit',
                  filter: {
                    name: 'Battle Droid',
                    token: true,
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
                        count: 2,
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
