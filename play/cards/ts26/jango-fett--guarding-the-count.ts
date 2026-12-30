import type { UnitDefinition } from '../definition.ts';

export const ts26JangoFettGuardingTheCount = {
  cardId: 'jango-fett--guarding-the-count',
  name: 'Jango Fett, Guarding the Count',
  kind: 'unit',
  aspects: ['Cunning', 'Villainy'],
  traits: ['Separatist', 'Bounty Hunter'],
  unique: true,
  cost: 5,
  power: 5,
  hp: 5,
  arena: 'ground',
  constant: [
    {
      condition: {
        kind: 'phase-event',
        event: 'own-base-attacked',
      },
      abilities: {
        keywords: ['Ambush'],
      },
    },
  ],
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            controller: 'enemy',
          },
          bind: 'chosen',
          optional: false,
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'modify',
                power: -3,
                hp: 0,
                duration: 'phase',
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
