import type { UnitDefinition } from '../definition.ts';

export const ts26PrimeMinisterAlmecSchemingPopulist = {
  cardId: 'prime-minister-almec--scheming-populist',
  name: 'Prime Minister Almec, Scheming Populist',
  kind: 'unit',
  aspects: ['Command', 'Cunning'],
  traits: ['Mandalorian', 'Official'],
  unique: true,
  cost: 4,
  power: 2,
  hp: 4,
  arena: 'ground',
  keywords: ['Saboteur'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            controller: 'friendly',
          },
          bind: 'chosen',
          optional: false,
          effects: [
            {
              kind: 'on-unit',
              target: 'chosen',
              operation: {
                kind: 'modify',
                power: 2,
                hp: 2,
                duration: 'phase',
              },
            },
            {
              kind: 'exhaust-units',
              filter: {
                controller: 'enemy',
                sameArenaAs: 'chosen',
                powerLessThan: 'chosen',
              },
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
