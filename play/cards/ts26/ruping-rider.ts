import type { UnitDefinition } from '../definition.ts';

export const ts26RupingRider = {
  cardId: 'ruping-rider',
  name: 'Ruping Rider',
  kind: 'unit',
  aspects: ['Aggression'],
  traits: ['Creature', 'Trooper'],
  cost: 4,
  power: 3,
  hp: 4,
  arena: 'ground',
  keywords: ['Grit'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'if',
          condition: {
            kind: 'base-damage-at-least',
            amount: 15,
          },
          effects: [
            {
              kind: 'damage-base',
              amount: 2,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
