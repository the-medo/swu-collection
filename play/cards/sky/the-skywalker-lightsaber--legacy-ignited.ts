import { skyUpgrade } from './define.ts';

export const skyTheSkywalkerLightsaberLegacyIgnited = skyUpgrade(
  'the-skywalker-lightsaber--legacy-ignited',
  {
    triggers: [
      {
        id: 'played',
        timing: 'played',
        effects: [
          {
            kind: 'inherit',
            trait: 'Jedi',
            effects: [{ kind: 'damage-unit', amount: 4, arena: 'any', optional: false }],
          },
        ],
      },
    ],
  },
);
