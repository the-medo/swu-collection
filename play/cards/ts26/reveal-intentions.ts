import type { EventDefinition } from '../definition.ts';

export const ts26RevealIntentions = {
  cardId: 'reveal-intentions',
  name: 'Reveal Intentions',
  kind: 'event',
  aspects: ['Cunning'],
  traits: ['Gambit'],
  cost: 1,
  effects: [
    {
      kind: 'reveal-hand',
      player: 'self',
      effects: [],
    },
    {
      kind: 'reveal-hand',
      player: 'enemy',
      effects: [],
    },
    {
      kind: 'player-order',
      self: [
        {
          kind: 'inspect-zone',
          zone: 'hand',
          player: 'enemy',
          chooser: 'self',
          filter: {},
          min: 1,
          max: 1,
          bind: 'discarded',
          effects: [
            {
              kind: 'move-cards',
              group: 'chosen',
              from: 'hand',
              to: 'discard',
            },
          ],
          group: 'chosen',
        },
      ],
      enemy: [
        {
          kind: 'inspect-zone',
          zone: 'hand',
          player: 'self',
          chooser: 'enemy',
          filter: {},
          min: 1,
          max: 1,
          bind: 'discarded',
          effects: [
            {
              kind: 'move-cards',
              group: 'chosen',
              from: 'hand',
              to: 'discard',
              discardBy: 'enemy',
            },
          ],
          group: 'chosen',
        },
      ],
    },
    {
      kind: 'draw-cards',
      amount: 1,
      player: 'each',
    },
  ],
} as const satisfies EventDefinition;
