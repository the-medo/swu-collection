import type { UnitDefinition } from '../definition.ts';

export const ts26BarrissOffeeItSOnlyAMatterOfTime = {
  cardId: 'barriss-offee--it-s-only-a-matter-of-time',
  name: "Barriss Offee, It's Only a Matter of Time",
  kind: 'unit',
  aspects: ['Cunning'],
  traits: ['Force', 'Jedi', 'Republic'],
  unique: true,
  cost: 5,
  power: 5,
  hp: 6,
  arena: 'ground',
  keywords: ['Hidden'],
  triggers: [
    {
      id: 'enemy-attack',
      timing: 'enemy-attack',
      optional: true,
      effects: [
        {
          kind: 'on-unit',
          target: 'subject',
          operation: {
            kind: 'give-token',
            token: 'experience',
            count: 1,
          },
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
