import type { UnitDefinition } from '../definition.ts';

export const ts26LomPykeMakingAWithdrawal = {
  cardId: 'lom-pyke--making-a-withdrawal',
  name: 'Lom Pyke, Making a Withdrawal',
  kind: 'unit',
  aspects: ['Command', 'Villainy'],
  traits: ['Underworld'],
  unique: true,
  cost: 5,
  power: 5,
  hp: 5,
  arena: 'ground',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'choose-mode',
          chooser: 'enemy',
          options: [
            {
              id: 'heal',
              effects: [
                {
                  kind: 'heal-own-base',
                  amount: 5,
                  player: 'enemy',
                  ifYouDo: [
                    {
                      kind: 'select-unit',
                      filter: {},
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
            {
              id: 'decline',
              effects: [],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
