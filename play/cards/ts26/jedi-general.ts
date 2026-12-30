import type { UnitDefinition } from '../definition.ts';

export const ts26JediGeneral = {
  cardId: 'jedi-general',
  name: 'Jedi General',
  kind: 'unit',
  aspects: ['Command'],
  traits: ['Force', 'Republic', 'Jedi'],
  cost: 5,
  power: 2,
  hp: 3,
  arena: 'ground',
  keywords: ['Ambush'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'create-unit',
          cardId: 'clone-trooper',
          count: {
            kind: 'cards-in-play-count',
            filter: {
              controller: 'friendly',
              roles: ['leader'],
              trait: 'Republic',
              excludeUpgrades: true,
            },
          },
          group: 'clones',
          effects: [
            {
              kind: 'each-unit',
              filter: { inGroup: 'clones' },
              bind: 'clone',
              effects: [
                {
                  kind: 'on-unit',
                  target: 'clone',
                  operation: {
                    kind: 'give-token',
                    token: 'experience',
                    count: 1,
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
