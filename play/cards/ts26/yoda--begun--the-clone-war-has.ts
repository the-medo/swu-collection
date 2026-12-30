import type { UnitDefinition } from '../definition.ts';

export const ts26YodaBegunTheCloneWarHas = {
  cardId: 'yoda--begun--the-clone-war-has',
  name: 'Yoda, Begun, the Clone War Has',
  kind: 'unit',
  aspects: ['Vigilance', 'Command', 'Heroism'],
  traits: ['Force', 'Jedi', 'Republic'],
  unique: true,
  cost: 5,
  power: 4,
  hp: 4,
  arena: 'ground',
  costReductions: [
    {
      condition: {
        kind: 'numeric-at-least',
        value: {
          kind: 'zone-size',
          zone: 'resources',
          player: 'self',
        },
        amount: 7,
      },
      amount: 2,
    },
  ],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'create-unit',
          cardId: 'clone-trooper',
          count: 1,
          phaseAbilities: {
            keywords: ['Sentinel'],
          },
        },
      ],
    },
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'create-unit',
          cardId: 'clone-trooper',
          count: 1,
          phaseAbilities: {
            keywords: ['Sentinel'],
          },
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
