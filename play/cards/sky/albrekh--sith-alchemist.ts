import { skyUnit } from './define.ts';

export const skyAlbrekhSithAlchemist = skyUnit('albrekh--sith-alchemist', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'search-deck',
          count: 8,
          filter: 'upgrade',
          max: 1,
          bind: 'upgrade',
          after: [{ kind: 'next-play', filter: {}, copyOf: 'upgrade', discount: 2 }],
        },
      ],
    },
  ],
});
