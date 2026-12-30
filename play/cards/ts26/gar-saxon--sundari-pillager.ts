import type { UnitDefinition } from '../definition.ts';

export const ts26GarSaxonSundariPillager = {
  cardId: 'gar-saxon--sundari-pillager',
  name: 'Gar Saxon, Sundari Pillager',
  kind: 'unit',
  aspects: ['Command', 'Aggression', 'Villainy'],
  traits: ['Mandalorian', 'Trooper'],
  unique: true,
  cost: 3,
  power: 1,
  hp: 5,
  arena: 'ground',
  keywords: ['Hidden', 'Overwhelm'],
  raid: 2,
  restore: 2,
} as const satisfies UnitDefinition;
