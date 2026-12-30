import { ic27Unit } from './define.ts';

export const ic27SupremeLeaderSnokeDarknessRising = ic27Unit(
  'supreme-leader-snoke--darkness-rising',
  {
    keywords: ['Overwhelm'],
    triggers: [
      {
        id: 'played',
        timing: 'played',
        effects: [
          {
            kind: 'damage-units',
            filter: {
              otherThan: 'source',
            },
            amount: 4,
            after: [
              {
                kind: 'draw-cards',
                amount: {
                  kind: 'group-defeated-count',
                  group: 'damaged-units',
                  controller: 'self',
                },
              },
            ],
          },
        ],
      },
    ],
  },
);
