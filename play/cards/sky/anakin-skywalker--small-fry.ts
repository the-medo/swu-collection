import { skyUnit } from './define.ts';

export const skyAnakinSkywalkerSmallFry = skyUnit('anakin-skywalker--small-fry', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'if',
          condition: {
            kind: 'units-at-least',
            filter: { controller: 'friendly', otherThan: 'source', unique: true },
            amount: 1,
          },
          effects: [{ kind: 'give-self-token', token: 'experience' }],
        },
      ],
    },
  ],
});
