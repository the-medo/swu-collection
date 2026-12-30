import type { UnitDefinition } from '../definition.ts';

export const ts26MotherTalzinStealingTheSpirit = {
  cardId: 'mother-talzin--stealing-the-spirit',
  name: 'Mother Talzin, Stealing the Spirit',
  kind: 'unit',
  aspects: ['Command', 'Cunning', 'Villainy'],
  traits: ['Force', 'Night'],
  unique: true,
  cost: 5,
  power: 5,
  hp: 4,
  arena: 'ground',
  keywords: ['Sentinel'],
  triggers: [
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [
        {
          kind: 'inspect-zone',
          zone: 'hand',
          player: 'enemy',
          chooser: 'self',
          filter: {},
          min: 1,
          max: 1,
          bind: 'victim',
          effects: [
            {
              kind: 'move-card',
              target: 'victim',
              from: 'hand',
              to: 'discard',
              effects: [
                {
                  kind: 'draw-cards',
                  amount: 1,
                  player: 'enemy',
                },
                {
                  kind: 'if',
                  condition: {
                    kind: 'card-matches',
                    target: 'victim',
                    filter: {
                      kind: 'unit',
                    },
                  },
                  effects: [
                    {
                      kind: 'grant-discard-play',
                      target: 'victim',
                      player: 'self',
                      free: false,
                      ignoreAspectPenalties: true,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
