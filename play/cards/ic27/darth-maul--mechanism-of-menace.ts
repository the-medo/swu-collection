import { ic27Leader } from './define.ts';

export const ic27DarthMaulMechanismOfMenace = ic27Leader('darth-maul--mechanism-of-menace', {
  leader: {
    actions: [
      {
        id: 'action',
        costs: [
          {
            kind: 'resources',
            amount: 1,
          },
          {
            kind: 'exhaust-self',
          },
        ],
        limit: null,
        effects: [
          {
            kind: 'select-unit',
            filter: {},
            bind: 'chosen',
            optional: false,
            effects: [
              {
                kind: 'on-unit',
                target: 'chosen',
                operation: {
                  kind: 'damage',
                  amount: 1,
                },
              },
            ],
          },
        ],
      },
    ],
  },
  unit: {
    triggers: [
      {
        id: 'attack',
        timing: 'attack',
        effects: [
          {
            kind: 'select-unit',
            filter: {},
            bind: 'chosen',
            optional: true,
            effects: [
              {
                kind: 'on-unit',
                target: 'chosen',
                operation: {
                  kind: 'damage',
                  amount: 1,
                },
              },
            ],
          },
        ],
      },
    ],
  },
});
