import { skyUnit } from './define.ts';

export const skyAdiGalliaRise = skyUnit('adi-gallia--rise', {
  raid: 3,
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
              id: 'grant-raid-3',
              effects: [
                {
                  kind: 'select-unit',
                  filter: { controller: 'friendly' },
                  bind: 'chosen',
                  optional: false,
                  effects: [
                    {
                      kind: 'on-unit',
                      target: 'chosen',
                      operation: {
                        kind: 'modify',
                        power: 0,
                        hp: 0,
                        duration: 'phase',
                        abilities: { raid: 3 },
                      },
                    },
                  ],
                },
              ],
            },
            {
              id: 'grant-overwhelm',
              effects: [
                {
                  kind: 'select-unit',
                  filter: { controller: 'friendly' },
                  bind: 'chosen',
                  optional: false,
                  effects: [
                    {
                      kind: 'on-unit',
                      target: 'chosen',
                      operation: {
                        kind: 'modify',
                        power: 0,
                        hp: 0,
                        duration: 'phase',
                        abilities: { keywords: ['Overwhelm'] },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});
