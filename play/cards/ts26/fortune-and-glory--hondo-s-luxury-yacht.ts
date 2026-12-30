import type { UnitDefinition } from '../definition.ts';

export const ts26FortuneAndGloryHondoSLuxuryYacht = {
  cardId: 'fortune-and-glory--hondo-s-luxury-yacht',
  name: "Fortune and Glory, Hondo's Luxury Yacht",
  kind: 'unit',
  aspects: ['Command', 'Cunning'],
  traits: ['Underworld', 'Vehicle', 'Transport'],
  unique: true,
  cost: 4,
  power: 3,
  hp: 5,
  arena: 'space',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            nonLeader: true,
            otherThan: 'source',
          },
          bind: 'captive',
          optional: false,
          effects: [
            {
              kind: 'capture-unit',
              guard: 'source',
              target: 'captive',
            },
          ],
        },
      ],
    },
  ],
  bounties: [
    {
      id: 'guard',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            controller: 'friendly',
          },
          bind: 'guard',
          optional: false,
          effects: [
            {
              kind: 'select-unit',
              filter: {
                nonLeader: true,
                otherThan: 'guard',
              },
              bind: 'captive',
              optional: false,
              effects: [
                {
                  kind: 'capture-unit',
                  guard: 'guard',
                  target: 'captive',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
