import type { UnitDefinition } from '../definition.ts';

export const ts26FivesIHaveProof = {
  cardId: 'fives--i-have-proof-',
  name: 'Fives, I Have Proof!',
  kind: 'unit',
  aspects: ['Cunning', 'Vigilance', 'Heroism'],
  traits: ['Republic', 'Clone', 'Trooper'],
  unique: true,
  cost: 6,
  power: 6,
  hp: 6,
  arena: 'ground',
  keywords: ['Sentinel'],
  gainPlayedOnEntry: true,
} as const satisfies UnitDefinition;
