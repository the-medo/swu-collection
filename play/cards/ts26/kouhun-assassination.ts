import type { EventDefinition } from '../definition.ts';

export const ts26KouhunAssassination = {
  cardId: 'kouhun-assassination',
  name: 'Kouhun Assassination',
  kind: 'event',
  aspects: ['Cunning', 'Vigilance', 'Villainy'],
  traits: ['Gambit'],
  cost: 3,
  effects: [
    {
      kind: 'inspect-zone',
      zone: 'hand',
      player: 'enemy',
      chooser: 'owner',
      filter: {},
      min: 0,
      max: 1,
      bind: 'discarded',
      effects: [
        {
          kind: 'move-card',
          target: 'discarded',
          from: 'hand',
          to: 'discard',
          discardBy: 'owner',
          effects: [
            {
              kind: 'select-unit',
              filter: {
                withoutTrait: 'Vehicle',
              },
              bind: 'chosen',
              optional: false,
              effects: [
                {
                  kind: 'on-unit',
                  target: 'chosen',
                  operation: {
                    kind: 'modify',
                    power: -8,
                    hp: -8,
                    duration: 'phase',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies EventDefinition;
