import { ic27Unit } from './define.ts';

export const ic27LukeSkywalkerOverplayingHisHand = ic27Unit(
  'luke-skywalker--overplaying-his-hand',
  {
    triggers: [
      {
        id: 'played',
        timing: 'played',
        effects: [
          {
            kind: 'select-unit',
            filter: {
              controller: 'enemy',
              nonLeader: true,
            },
            bind: 'chosen',
            optional: true,
            effects: [
              {
                kind: 'unit-to-deck',
                target: 'chosen',
                position: 'bottom',
              },
              {
                kind: 'draw-cards',
                ownerOf: 'chosen',
                amount: 2,
              },
            ],
          },
        ],
      },
    ],
  },
);
