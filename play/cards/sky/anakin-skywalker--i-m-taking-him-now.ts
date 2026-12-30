import { skyUnit } from './define.ts';

export const skyAnakinSkywalkerIMTakingHimNow = skyUnit('anakin-skywalker--i-m-taking-him-now', {
  keywords: ['Overwhelm'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'deal-5-to-an-enemy-unit',
              effects: [
                {
                  kind: 'select-unit',
                  filter: { controller: 'enemy' },
                  bind: 'chosen',
                  optional: false,
                  effects: [
                    { kind: 'on-unit', target: 'chosen', operation: { kind: 'damage', amount: 5 } },
                  ],
                },
              ],
            },
            {
              id: 'deal-2-to-each-enemy-unit',
              effects: [{ kind: 'damage-units', amount: 2, filter: { controller: 'enemy' } }],
            },
          ],
        },
      ],
    },
  ],
});
