import type { UnitDefinition } from '../definition.ts';

export const ts26RushClovisTrappedByAuthority = {
  cardId: 'rush-clovis--trapped-by-authority',
  name: 'Rush Clovis, Trapped by Authority',
  kind: 'unit',
  aspects: ['Vigilance', 'Command'],
  traits: ['Separatist', 'Official'],
  unique: true,
  cost: 2,
  power: 2,
  hp: 3,
  arena: 'ground',
  keywords: ['Ambush'],
  restore: 2,
} as const satisfies UnitDefinition;
