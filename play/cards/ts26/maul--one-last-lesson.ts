import type { UnitDefinition } from '../definition.ts';

export const ts26MaulOneLastLesson = {
  cardId: 'maul--one-last-lesson',
  name: 'Maul, One Last Lesson',
  kind: 'unit',
  aspects: ['Aggression', 'Cunning'],
  traits: ['Force', 'Underworld'],
  unique: true,
  cost: 4,
  power: 5,
  hp: 4,
  arena: 'ground',
  keywords: ['Sentinel'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            controller: 'friendly',
            otherThan: 'source',
          },
          bind: 'chosen',
          optional: true,
          forAttack: {},
          effects: [
            {
              kind: 'attack-bound',
              target: 'chosen',
              optional: false,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
