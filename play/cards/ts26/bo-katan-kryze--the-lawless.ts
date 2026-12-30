import type { UnitDefinition } from '../definition.ts';

export const ts26BoKatanKryzeTheLawless = {
  cardId: 'bo-katan-kryze--the-lawless',
  name: 'Bo-Katan Kryze, The Lawless',
  kind: 'unit',
  aspects: ['Aggression'],
  traits: ['Mandalorian', 'Trooper'],
  unique: true,
  cost: 2,
  power: 1,
  hp: 4,
  arena: 'ground',
  keywords: ['Hidden', 'Grit'],
} as const satisfies UnitDefinition;
