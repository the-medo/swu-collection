import { ic27Unit } from './define.ts';

export const ic27PadmAmidalaWithGreatPleasure = ic27Unit('padm--amidala--with-great-pleasure', {
  keywords: ['Sentinel'],
  auras: [
    {
      id: 'allies',
      filter: {
        controller: 'friendly',
        otherThan: 'source',
        anyAspect: ['Heroism'],
      },
      power: 3,
      hp: 3,
    },
  ],
});
