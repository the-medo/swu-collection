import { skyUnit } from './define.ts';

export const skyTrudgenTrophyCollector = skyUnit('trudgen--trophy-collector', {
  triggers: [
    {
      id: 'enemy-defeated',
      timing: 'enemy-defeated',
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
              operation: { kind: 'give-token', token: 'experience', count: 1 },
            },
          ],
        },
      ],
    },
  ],
});
