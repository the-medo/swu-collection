import type { UnitDefinition } from '../definition.ts';

export const ts26ZitonMojSowingChaos = {
  cardId: 'ziton-moj--sowing-chaos',
  name: 'Ziton Moj, Sowing Chaos',
  kind: 'unit',
  aspects: ['Aggression', 'Cunning', 'Villainy'],
  traits: ['Underworld'],
  unique: true,
  cost: 4,
  power: 4,
  hp: 4,
  arena: 'ground',
  keywords: ['Ambush'],
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'select-unit',
          filter: {
            controller: 'friendly',
          },
          bind: 'ally',
          optional: false,
          allowMissing: true,
          effects: [
            {
              kind: 'select-unit',
              filter: {
                controller: 'enemy',
              },
              bind: 'foe',
              optional: false,
              allowMissing: true,
              effects: [
                {
                  kind: 'damage-bound',
                  targets: ['ally', 'foe'],
                  amount: 1,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
