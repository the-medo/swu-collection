import type { CardEffect, CardFilter, Condition } from '../definition.ts';
import { skyUnit } from './define.ts';

const available = (filter: CardFilter): Condition => ({
  kind: 'numeric-at-least',
  value: { kind: 'zone-size', zone: 'discard', player: 'self', filter },
  amount: 1,
});
const choice = (trait: 'Jedi' | 'Mandalorian', effects: CardEffect[]) => ({
  id: 'inherit-' + trait.toLowerCase(),
  condition: available({ trait }),
  effects: [{ kind: 'inherit' as const, trait, effects }],
});
const self = { kind: 'give-self-token', token: 'experience' } as const;

export const skyGroguChildOfTwoWorlds = skyUnit('grogu--child-of-two-worlds', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'choose-mode',
          options: [
            choice('Jedi', [
              {
                kind: 'select-unit',
                filter: {},
                bind: 'unit',
                optional: false,
                effects: [
                  {
                    kind: 'select-target',
                    bases: 'any',
                    bind: 'base',
                    optional: false,
                    effects: [
                      {
                        kind: 'damage-assignments',
                        assignments: [
                          { target: 'unit', amount: 2 },
                          { target: 'base', amount: 2 },
                        ],
                      },
                    ],
                  },
                ],
                otherwise: [{ kind: 'damage-base', amount: 2 }],
              },
            ]),
            choice('Mandalorian', [
              {
                kind: 'select-unit',
                filter: { controller: 'friendly', otherThan: 'source' },
                bind: 'other',
                optional: false,
                effects: [
                  {
                    kind: 'each-unit',
                    filter: { anyOf: [{ sameAs: 'source' }, { sameAs: 'other' }] },
                    bind: 'recipient',
                    effects: [
                      {
                        kind: 'on-unit',
                        target: 'recipient',
                        operation: { kind: 'give-token', token: 'experience', count: 1 },
                      },
                    ],
                  },
                ],
                otherwise: [self],
              },
            ]),
            {
              id: 'decline-inherit',
              effects: [],
              condition: available({ anyOf: [{ trait: 'Jedi' }, { trait: 'Mandalorian' }] }),
            },
          ],
        },
      ],
    },
  ],
});
