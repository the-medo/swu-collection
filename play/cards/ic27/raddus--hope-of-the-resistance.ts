import { ic27Unit } from './define.ts';

export const ic27RaddusHopeOfTheResistance = ic27Unit('raddus--hope-of-the-resistance', {
  restore: 3,
  enemyPlayCostIncreases: [
    {
      filter: {},
      amount: 3,
      condition: {
        kind: 'unit-matches',
        target: 'source',
        filter: {
          exhausted: true,
        },
      },
    },
  ],
});
