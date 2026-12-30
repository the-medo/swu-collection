import { skyUpgrade } from './define.ts';

export const skyKyloRenSHelmetReforged = skyUpgrade('kylo-ren-s-helmet--reforged', {
  actions: [
    {
      id: 'action',
      costs: [],
      limit: null,
      effects: [
        {
          kind: 'play-card',
          from: 'discard',
          filter: { kind: 'upgrade' },
          optional: false,
          target: 'source',
          attachFilter: { name: 'Kylo Ren' },
        },
      ],
      zone: 'discard',
      requiresPlayable: true,
    },
  ],
});
