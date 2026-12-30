import { ic27Unit } from './define.ts';

export const ic27TantiveIvForAlderaan = ic27Unit('tantive-iv--for-alderaan', {
  auras: [
    {
      id: 'allies',
      filter: {
        controller: 'friendly',
        otherThan: 'source',
        trait: 'Rebel',
      },
      abilities: {
        raid: 2,
        keywords: ['Saboteur'],
      },
    },
  ],
});
