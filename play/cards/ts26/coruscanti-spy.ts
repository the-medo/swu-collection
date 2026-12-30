import type { UnitDefinition } from '../definition.ts';

export const ts26CoruscantiSpy = {
  cardId: 'coruscanti-spy',
  name: 'Coruscanti Spy',
  kind: 'unit',
  aspects: ['Command'],
  traits: ['Official'],
  cost: 1,
  power: 0,
  hp: 2,
  arena: 'ground',
  raid: 2,
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'none',
              effects: [],
            },
            {
              id: 'friendly',
              effects: [
                {
                  kind: 'heal-own-base',
                  amount: 2,
                },
              ],
            },
            {
              id: 'enemy',
              effects: [
                {
                  kind: 'heal-own-base',
                  amount: 2,
                  player: 'enemy',
                },
              ],
            },
            {
              id: 'both',
              effects: [
                {
                  kind: 'heal-bases',
                  amount: 2,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
