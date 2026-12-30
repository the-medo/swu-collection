import { ic27Unit } from './define.ts';

export const ic27ObiWanKenobiISenseATrap = ic27Unit('obi-wan-kenobi--i-sense-a-trap', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      optional: true,
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'recover',
              effects: [
                {
                  kind: 'play-card',
                  from: 'discard',
                  filter: {
                    kind: 'unit',
                    defeatedThisPhase: true,
                  },
                  optional: false,
                  discount: 5,
                },
              ],
            },
            {
              id: 'weaken',
              effects: [
                {
                  kind: 'select-unit',
                  filter: {
                    enteredThisPhase: true,
                  },
                  bind: 'chosen',
                  optional: false,
                  effects: [
                    {
                      kind: 'on-unit',
                      target: 'chosen',
                      operation: {
                        kind: 'modify',
                        power: -5,
                        hp: -5,
                        duration: 'phase',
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
});
