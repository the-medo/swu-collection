import type { UpgradeDefinition } from '../definition.ts';

export const ts26Underestimated = {
  cardId: 'underestimated',
  name: 'Underestimated',
  kind: 'upgrade',
  aspects: ['Cunning'],
  traits: ['Innate'],
  cost: 1,
  token: false,
  modifiers: {
    power: 2,
    hp: 1,
  },
  attachTo: 'unit',
  attachFilter: {
    maxCost: 4,
  },
} as const satisfies UpgradeDefinition;
