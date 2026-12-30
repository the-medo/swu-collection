import { ic27Unit } from './define.ts';

export const ic27ThirdSisterReckless = ic27Unit('third-sister--reckless', {
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            arena: 'ground',
            controller: 'friendly',
          },
          bind: 'ally',
          optional: false,
          allowMissing: true,
          effects: [
            {
              kind: 'select-unit',
              filter: {
                arena: 'ground',
                controller: 'enemy',
              },
              bind: 'foe',
              optional: false,
              allowMissing: true,
              effects: [
                {
                  kind: 'damage-bound',
                  targets: ['ally', 'foe'],
                  amount: 1,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});
