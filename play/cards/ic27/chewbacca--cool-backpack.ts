import { ic27Unit } from './define.ts';

export const ic27ChewbaccaCoolBackpack = ic27Unit('chewbacca--cool-backpack', {
  keywords: ['Sentinel'],
  constant: [
    {
      condition: {
        kind: 'unit-matches',
        target: 'source',
        filter: {
          damaged: true,
        },
      },
      power: 4,
    },
  ],
});
