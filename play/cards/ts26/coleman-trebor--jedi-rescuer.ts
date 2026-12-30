import type { UnitDefinition } from '../definition.ts';

export const ts26ColemanTreborJediRescuer = {
  cardId: 'coleman-trebor--jedi-rescuer',
  name: 'Coleman Trebor, Jedi Rescuer',
  kind: 'unit',
  aspects: ['Vigilance', 'Aggression', 'Heroism'],
  traits: ['Force', 'Jedi', 'Republic'],
  unique: true,
  cost: 1,
  power: 2,
  hp: 2,
  arena: 'ground',
  keywords: ['Hidden'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'with-value',
          name: 'prior',
          value: {
            kind: 'phase-count',
            event: 'enemy-base-damage',
            player: 'self',
          },
          effects: [
            {
              kind: 'damage-bases',
              amount: 1,
              targets: 'enemy',
            },
            {
              kind: 'heal-own-base',
              amount: {
                kind: 'difference',
                left: {
                  kind: 'phase-count',
                  event: 'enemy-base-damage',
                  player: 'self',
                },
                right: {
                  kind: 'value',
                  name: 'prior',
                },
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
