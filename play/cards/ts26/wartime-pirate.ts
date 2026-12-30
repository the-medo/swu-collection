import type { UnitDefinition } from '../definition.ts';

export const ts26WartimePirate = {
  cardId: 'wartime-pirate',
  name: 'Wartime Pirate',
  kind: 'unit',
  aspects: ['Aggression'],
  traits: ['Underworld', 'Vehicle', 'Capital Ship'],
  cost: 3,
  power: 4,
  hp: 4,
  arena: 'space',
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'select-unit',
          filter: {},
          bind: 'chosen',
          optional: false,
          chooser: 'enemy',
          effects: [
            {
              kind: 'damage-target',
              target: 'chosen',
              amount: 1,
              player: 'enemy',
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
