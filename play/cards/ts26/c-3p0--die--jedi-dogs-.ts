import type { UnitDefinition } from '../definition.ts';

export const ts26C3p0DieJediDogs = {
  cardId: 'c-3p0--die--jedi-dogs-',
  name: 'C-3P0, Die, Jedi Dogs!',
  kind: 'unit',
  aspects: ['Vigilance', 'Command'],
  traits: ['Droid'],
  unique: true,
  cost: 2,
  power: 2,
  hp: 5,
  arena: 'ground',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'on-unit',
          target: 'source',
          operation: {
            kind: 'take-control',
            player: 'enemy',
          },
        },
      ],
    },
  ],
  actions: [
    {
      id: 'action',
      anyPlayer: 'opponents',
      costs: [
        {
          kind: 'exhaust-self',
        },
      ],
      limit: null,
      effects: [
        {
          kind: 'select-unit',
          filter: {
            arena: 'ground',
            otherThan: 'source',
          },
          bind: 'chosen',
          optional: false,
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'damage',
                amount: {
                  kind: 'unit-stat',
                  target: 'source',
                  stat: 'power',
                },
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
