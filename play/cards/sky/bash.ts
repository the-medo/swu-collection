import { skyEvent } from './define.ts';

export const skyBash = skyEvent('bash', [
  {
    kind: 'select-unit',
    filter: { controller: 'friendly' },
    bind: 'dealer',
    optional: false,
    effects: [
      {
        kind: 'select-unit',
        filter: { otherThan: 'dealer', sameArenaAs: 'dealer' },
        bind: 'chosen',
        optional: false,
        effects: [
          {
            kind: 'on-unit',
            target: 'chosen',
            operation: {
              kind: 'damage',
              amount: { kind: 'unit-stat', target: 'dealer', stat: 'remaining-hp' },
              source: 'dealer',
            },
          },
        ],
      },
    ],
  },
]);
