import { skyUnit } from './define.ts';

export const skyDarthVaderFueledByHate = skyUnit('darth-vader--fueled-by-hate', {
  constant: [
    {
      condition: { kind: 'always' },
      power: {
        kind: 'zone-size',
        zone: 'discard',
        player: 'self',
        filter: { name: 'Anakin Skywalker' },
        multiplier: 2,
      },
    },
    {
      condition: {
        kind: 'numeric-at-least',
        value: { kind: 'unit-stat', target: 'source', stat: 'power' },
        amount: 10,
      },
      abilities: { keywords: ['Saboteur'] },
    },
  ],
});
