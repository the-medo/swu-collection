import { skyUnit } from './define.ts';

export const skyMaceWinduDoubleWhammy = skyUnit('mace-windu--double-whammy', {
  keywords: ['Overwhelm'],
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'if',
          condition: { kind: 'attacking-unit', filter: {} },
          effects: [
            {
              kind: 'on-unit',
              target: 'source',
              operation: {
                kind: 'modify',
                power: { kind: 'unit-stat', target: 'source', stat: 'power' },
                hp: 0,
                duration: 'attack',
              },
            },
          ],
        },
      ],
    },
  ],
});
