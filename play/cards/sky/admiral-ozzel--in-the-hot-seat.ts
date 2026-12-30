import { skyUnit } from './define.ts';

export const skyAdmiralOzzelInTheHotSeat = skyUnit('admiral-ozzel--in-the-hot-seat', {
  bolster: 1,
  triggers: [
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'select-unit',
          filter: { controller: 'enemy' },
          bind: 'chosen',
          optional: false,
          effects: [{ kind: 'on-unit', target: 'chosen', operation: { kind: 'exhaust' } }],
        },
      ],
    },
  ],
});
