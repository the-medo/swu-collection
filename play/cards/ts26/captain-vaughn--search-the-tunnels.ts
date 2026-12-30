import type { UnitDefinition } from '../definition.ts';

export const ts26CaptainVaughnSearchTheTunnels = {
  cardId: 'captain-vaughn--search-the-tunnels',
  name: 'Captain Vaughn, Search the Tunnels',
  kind: 'unit',
  aspects: ['Vigilance', 'Heroism'],
  traits: ['Republic', 'Clone', 'Trooper'],
  unique: true,
  cost: 3,
  power: 2,
  hp: 5,
  arena: 'ground',
  keywords: ['Grit'],
  triggers: [
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'search-deck',
          count: 3,
          filter: 'any',
          max: 1,
          reveal: false,
          afterEvenIfEmpty: true,
          after: [
            {
              kind: 'inspect-zone',
              zone: 'hand',
              player: 'self',
              chooser: 'self',
              filter: {},
              min: 1,
              max: 1,
              bind: 'top',
              effects: [
                {
                  kind: 'move-card',
                  target: 'top',
                  from: 'hand',
                  to: 'deck-top',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
