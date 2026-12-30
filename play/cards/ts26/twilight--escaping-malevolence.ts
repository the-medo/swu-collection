import type { UnitDefinition } from '../definition.ts';

export const ts26TwilightEscapingMalevolence = {
  cardId: 'twilight--escaping-malevolence',
  name: 'Twilight, Escaping Malevolence',
  kind: 'unit',
  aspects: ['Vigilance', 'Heroism'],
  traits: ['Republic', 'Vehicle', 'Transport'],
  unique: true,
  cost: 3,
  power: 3,
  hp: 4,
  arena: 'space',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'if',
          condition: {
            kind: 'numeric-at-least',
            value: {
              kind: 'zone-size',
              player: 'self',
              zone: 'discard',
            },
            amount: 5,
          },
          effects: [
            {
              kind: 'heal-own-base',
              amount: 3,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
