import { ic27Unit } from './define.ts';

export const ic27MorganElsbethTalesBasedOnTruths = ic27Unit(
  'morgan-elsbeth--tales-based-on-truths',
  {
    triggers: [
      {
        id: 'attack',
        timing: 'attack',
        effects: [
          {
            kind: 'reveal-top',
            player: 'self',
            bind: 'top',
            effects: [
              {
                kind: 'if',
                condition: {
                  kind: 'card-matches',
                  target: 'top',
                  filter: {
                    minCost: 6,
                  },
                },
                effects: [
                  {
                    kind: 'draw-card',
                    target: 'top',
                  },
                ],
                otherwise: [
                  {
                    kind: 'move-card',
                    target: 'top',
                    from: 'deck',
                    to: 'discard',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
);
