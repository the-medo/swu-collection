import type { EventDefinition } from '../definition.ts';

export const ts26UrgentMission = {
  cardId: 'urgent-mission',
  name: 'Urgent Mission',
  kind: 'event',
  aspects: ['Aggression', 'Heroism'],
  traits: ['Plan'],
  cost: 2,
  effects: [
    {
      kind: 'damage-own-base',
      amount: 2,
    },
    {
      kind: 'draw-cards',
      amount: 2,
    },
  ],
} as const satisfies EventDefinition;
