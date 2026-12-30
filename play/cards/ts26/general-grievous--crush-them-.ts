import type { UnitDefinition } from '../definition.ts';

export const ts26GeneralGrievousCrushThem = {
  cardId: 'general-grievous--crush-them-',
  name: 'General Grievous, Crush Them!',
  kind: 'unit',
  aspects: ['Command', 'Villainy'],
  traits: ['Separatist', 'Official'],
  unique: true,
  cost: 5,
  power: 0,
  hp: 0,
  arena: 'ground',
  constant: [
    {
      condition: {
        kind: 'always',
      },
      power: {
        kind: 'zone-size',
        zone: 'resources',
        player: 'self',
      },
      hp: {
        kind: 'zone-size',
        zone: 'resources',
        player: 'self',
      },
    },
    {
      condition: {
        kind: 'unit-matches',
        target: 'source',
        filter: {
          damaged: false,
        },
      },
      abilities: {
        keywords: ['Sentinel'],
      },
    },
  ],
} as const satisfies UnitDefinition;
