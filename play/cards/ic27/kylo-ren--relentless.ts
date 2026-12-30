import { ic27Unit } from './define.ts';

export const ic27KyloRenRelentless = ic27Unit('kylo-ren--relentless', {
  keywords: ['Hidden'],
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      condition: {
        kind: 'first-attack-this-phase',
        target: 'source',
      },
      effects: [
        {
          kind: 'on-unit',
          target: 'source',
          operation: {
            kind: 'ready',
          },
        },
      ],
    },
  ],
});
