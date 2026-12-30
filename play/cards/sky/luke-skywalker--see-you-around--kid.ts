import { skyUnit } from './define.ts';

export const skyLukeSkywalkerSeeYouAroundKid = skyUnit('luke-skywalker--see-you-around--kid', {
  bolster: 2,
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            {
              id: 'ground',
              effects: [
                { kind: 'exhaust-units', filter: { arena: 'ground', otherThan: 'source' } },
              ],
            },
            {
              id: 'space',
              effects: [{ kind: 'exhaust-units', filter: { arena: 'space', otherThan: 'source' } }],
            },
          ],
        },
      ],
    },
    {
      id: 'regroup-start',
      timing: 'regroup-start',
      effects: [{ kind: 'on-unit', target: 'source', operation: { kind: 'defeat' } }],
    },
  ],
});
