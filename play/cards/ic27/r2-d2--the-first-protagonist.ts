import { ic27Unit } from './define.ts';

export const ic27R2D2TheFirstProtagonist = ic27Unit('r2-d2--the-first-protagonist', {
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'ready',
              effects: [
                {
                  kind: 'select-resources',
                  player: 'self',
                  chooser: 'owner',
                  exhausted: 'any',
                  min: 1,
                  max: 1,
                  operation: 'ready',
                },
              ],
            },
            {
              id: 'damage',
              effects: [
                {
                  kind: 'select-unit',
                  filter: {
                    arena: 'ground',
                  },
                  bind: 'chosen',
                  optional: false,
                  effects: [
                    {
                      kind: 'on-unit',
                      target: 'chosen',
                      operation: {
                        kind: 'damage',
                        amount: 1,
                      },
                    },
                  ],
                },
              ],
            },
            {
              id: 'look',
              effects: [
                {
                  kind: 'look-deck',
                  count: 1,
                  mode: 'discard-one',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});
