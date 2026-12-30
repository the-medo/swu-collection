import { skyUpgrade } from './define.ts';

export const skyLeiaSLightsaberFinishMyJourney = skyUpgrade(
  'leia-s-lightsaber--finish-my-journey',
  {
    triggers: [
      {
        id: 'played',
        timing: 'played',
        effects: [
          {
            kind: 'if',
            condition: {
              kind: 'card-matches',
              target: 'attached',
              filter: { anyOf: [{ name: 'Rey' }, { name: 'Leia Organa' }] },
            },
            effects: [
              {
                kind: 'attack-bound',
                target: 'attached',
                optional: true,
                combatFirst: { kind: 'always' },
              },
            ],
          },
        ],
      },
    ],
  },
);
