import type { UnitDefinition } from '../definition.ts';

export const ts26ReliefFrigate = {
  cardId: 'relief-frigate',
  name: 'Relief Frigate',
  kind: 'unit',
  aspects: ['Vigilance'],
  traits: ['Republic', 'Vehicle', 'Capital Ship'],
  cost: 5,
  power: 3,
  hp: 7,
  arena: 'space',
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'select-target',
          bases: 'any',
          bind: 'excluded',
          optional: false,
          effects: [
            {
              kind: 'heal-bases',
              except: 'excluded',
              amount: 3,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
