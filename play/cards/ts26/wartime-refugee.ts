import type { UnitDefinition } from '../definition.ts';

export const ts26WartimeRefugee = {
  cardId: 'wartime-refugee',
  name: 'Wartime Refugee',
  kind: 'unit',
  aspects: ['Vigilance'],
  traits: ["Twi'lek"],
  cost: 1,
  power: 2,
  hp: 3,
  arena: 'ground',
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'heal-own-base',
          amount: 1,
          player: 'enemy',
        },
      ],
    },
  ],
} as const satisfies UnitDefinition;
