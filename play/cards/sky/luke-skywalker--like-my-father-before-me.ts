import { skyUnit } from './define.ts';

export const skyLukeSkywalkerLikeMyFatherBeforeMe = skyUnit(
  'luke-skywalker--like-my-father-before-me',
  {
    restore: 5,
    triggers: [
      {
        id: 'played',
        timing: 'played',
        effects: [
          {
            kind: 'inherit',
            trait: 'Jedi',
            effects: [{ kind: 'defeat-unit', filter: { nonLeader: true }, optional: false }],
          },
        ],
      },
    ],
  },
);
