import type { UnitDefinition } from '../definition.ts';

export const ts26MoraloEvalInfamousMurderer = {
  cardId: 'moralo-eval--infamous-murderer',
  name: 'Moralo Eval, Infamous Murderer',
  kind: 'unit',
  aspects: ['Cunning', 'Villainy'],
  traits: ['Underworld'],
  unique: true,
  cost: 3,
  power: 3,
  hp: 2,
  arena: 'ground',
  keywords: ['Shielded'],
  triggers: [
    {
      id: 'own-base-damaged',
      timing: 'own-base-damaged',
      condition: {
        kind: 'value-at-least',
        name: 'enemy-combat-damage',
        amount: 1,
      },
      effects: [
        {
          kind: 'select-unit',
          filter: {},
          bind: 'chosen',
          optional: true,
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'damage',
                amount: 1,
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
