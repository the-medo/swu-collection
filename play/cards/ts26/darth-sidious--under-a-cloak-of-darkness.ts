import type { UnitDefinition } from '../definition.ts';

export const ts26DarthSidiousUnderACloakOfDarkness = {
  cardId: 'darth-sidious--under-a-cloak-of-darkness',
  name: 'Darth Sidious, Under a Cloak of Darkness',
  kind: 'unit',
  aspects: ['Vigilance', 'Command', 'Villainy'],
  traits: ['Force', 'Separatist', 'Sith'],
  unique: true,
  cost: 6,
  power: 4,
  hp: 6,
  arena: 'ground',
  keywords: ['Hidden'],
  auras: [
    {
      id: 'allies',
      filter: {
        controller: 'friendly',
        otherThan: 'source',
        trait: 'Separatist',
      },
      power: 1,
    },
  ],
  triggers: [
    {
      id: 'unit-defeated',
      timing: 'unit-defeated',
      condition: {
        kind: 'unit-matches',
        target: 'subject',
        filter: {
          token: false,
        },
      },
      effects: [
        {
          kind: 'create-unit',
          cardId: 'battle-droid',
          count: 1,
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
