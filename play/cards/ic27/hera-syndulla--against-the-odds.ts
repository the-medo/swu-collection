import { ic27Unit } from './define.ts';

export const ic27HeraSyndullaAgainstTheOdds = ic27Unit('hera-syndulla--against-the-odds', {
  triggers: [
    {
      id: 'friendly-card-played',
      timing: 'friendly-card-played',
      excludeSelf: true,
      condition: {
        kind: 'card-matches',
        target: 'subject',
        filter: {
          trait: 'Rebel',
        },
      },
      effects: [
        {
          kind: 'damage-base',
          amount: 1,
        },
      ],
    },
  ],
});
