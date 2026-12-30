import { skyUnit } from './define.ts';

export const skyThrawnSLegionnaire = skyUnit('thrawn-s-legionnaire', {
  triggers: [
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'inherit',
          trait: 'Trooper',
          effects: [
            {
              kind: 'move-card',
              target: 'source',
              from: 'discard',
              fromPlayer: 'self',
              to: 'hand',
            },
          ],
          another: true,
        },
      ],
    },
  ],
});
