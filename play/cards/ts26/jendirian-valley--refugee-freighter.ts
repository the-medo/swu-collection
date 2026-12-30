import type { UnitDefinition } from '../definition.ts';

export const ts26JendirianValleyRefugeeFreighter = {
  cardId: 'jendirian-valley--refugee-freighter',
  name: 'Jendirian Valley, Refugee Freighter',
  kind: 'unit',
  aspects: ['Vigilance', 'Command'],
  traits: ['Republic', 'Vehicle', 'Transport'],
  unique: true,
  cost: 4,
  power: 1,
  hp: 5,
  arena: 'space',
  restore: 1,
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'search-deck',
          count: 8,
          filter: 'any',
          max: 1,
          reveal: false,
          destination: 'resources',
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
