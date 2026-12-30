import type { UpgradeDefinition } from '../definition.ts';

export const ts26Champion = {
  cardId: 'champion',
  name: 'Champion',
  kind: 'upgrade',
  aspects: ['Vigilance'],
  traits: ['Innate'],
  cost: 5,
  token: false,
  modifiers: {
    power: 4,
    hp: 4,
  },
  attachTo: 'unit',
} as const satisfies UpgradeDefinition;
