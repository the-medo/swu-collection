import type { UnitDefinition } from '../definition.ts';

export const ts26ArenaReekLumberingBeast = {
  cardId: 'arena-reek--lumbering-beast',
  name: 'Arena Reek, Lumbering Beast',
  kind: 'unit',
  aspects: ['Vigilance'],
  traits: ['Creature'],
  unique: true,
  cost: 4,
  power: 4,
  hp: 5,
  arena: 'ground',
  keywords: ['Sentinel'],
} as const satisfies UnitDefinition;
