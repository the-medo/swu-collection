import { skyUnit } from './define.ts';

export const skyEzraBridgerFollowTheLight = skyUnit('ezra-bridger--follow-the-light', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'inspect-zone',
          zone: 'hand',
          player: 'self',
          chooser: 'self',
          filter: {},
          min: 0,
          max: 1,
          bind: 'discarded',
          effects: [
            {
              kind: 'move-card',
              target: 'discarded',
              from: 'hand',
              to: 'discard',
              effects: [
                {
                  kind: 'select-unit',
                  filter: {
                    nonLeader: true,
                    costEquals: { kind: 'card-cost', target: 'discarded' },
                  },
                  bind: 'chosen',
                  optional: false,
                  effects: [
                    { kind: 'on-unit', target: 'chosen', operation: { kind: 'return-to-hand' } },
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
