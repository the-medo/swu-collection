import type { UnitDefinition } from '../definition.ts';

export const ts26PreVizslaForMandalore = {
  cardId: 'pre-vizsla--for-mandalore-',
  name: 'Pre Vizsla, For Mandalore!',
  kind: 'unit',
  aspects: ['Cunning', 'Villainy'],
  traits: ['Mandalorian', 'Trooper'],
  unique: true,
  cost: 3,
  power: 4,
  hp: 3,
  arena: 'ground',
  keywords: ['Hidden', 'Saboteur'],
} as const satisfies UnitDefinition;
