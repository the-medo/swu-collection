import { skyLeader } from './define.ts';

export const skyReyAllTheJedi = skyLeader('rey--all-the-jedi', {
  leader: {
    actions: [
      {
        id: 'action',
        costs: [{ kind: 'exhaust-self' }],
        limit: null,
        effects: [
          {
            kind: 'play-card',
            from: 'hand',
            filter: { kind: 'unit' },
            optional: false,
            effects: [
              {
                kind: 'search-deck',
                count: 3,
                filter: 'any',
                max: 1,
                trait: 'Jedi',
                destination: 'discard',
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
        id: 'deployed',
        timing: 'deployed',
        effects: [
          {
            kind: 'inherit',
            trait: 'Jedi',
            effects: [{ kind: 'use-inherited-abilities', timing: 'played' }],
          },
        ],
      },
      {
        id: 'attack',
        timing: 'attack',
        effects: [
          {
            kind: 'inherit',
            trait: 'Jedi',
            effects: [{ kind: 'use-inherited-abilities', timing: 'attack' }],
          },
        ],
      },
    ],
  },
});
