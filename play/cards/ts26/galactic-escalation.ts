import type { EventDefinition } from '../definition.ts';

export const ts26GalacticEscalation = {
  cardId: 'galactic-escalation',
  name: 'Galactic Escalation',
  kind: 'event',
  aspects: ['Command'],
  traits: ['Supply'],
  cost: 2,
  effects: [
    {
      kind: 'resource-top',
      optional: false,
    },
    {
      kind: 'resource-top',
      player: 'enemy',
      optional: false,
    },
  ],
} as const satisfies EventDefinition;
