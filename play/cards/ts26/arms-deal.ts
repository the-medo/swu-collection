import type { EventDefinition } from '../definition.ts';

export const ts26ArmsDeal = {
  cardId: 'arms-deal',
  name: 'Arms Deal',
  kind: 'event',
  aspects: ['Aggression'],
  traits: ['Supply'],
  cost: 2,
  effects: [
    {
      kind: 'draw-cards',
      amount: 2,
      player: 'each',
    },
  ],
} as const satisfies EventDefinition;
