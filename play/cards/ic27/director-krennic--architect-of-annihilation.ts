import { ic27Unit } from './define.ts';

// The preview and final actions have opposite printed-cost restrictions.
// Keep the original action in the retained 1.5 bundle for recorded games.
const krennic = (cost: { minCost: 7 } | { maxCost: 7 }) =>
  ic27Unit('director-krennic--architect-of-annihilation', {
    actions: [
      {
        id: 'action',
        costs: [
          {
            kind: 'exhaust-self',
          },
        ],
        limit: null,
        effects: [
          {
            kind: 'play-card',
            from: 'hand',
            filter: {
              kind: 'unit',
              ...cost,
            },
            optional: true,
            discount: 2,
          },
        ],
      },
    ],
  });

export const ic27DirectorKrennicArchitectOfAnnihilation = krennic({ minCost: 7 });
export const previewDirectorKrennic = krennic({ maxCost: 7 });
