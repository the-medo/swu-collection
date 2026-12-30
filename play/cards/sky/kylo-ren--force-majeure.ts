import { skyLeader } from './define.ts';

export const skyKyloRenForceMajeure = skyLeader('kylo-ren--force-majeure', {
  leader: {
    actions: [
      {
        id: 'action',
        costs: [{ kind: 'resources', amount: 1 }, { kind: 'exhaust-self' }],
        limit: null,
        effects: [
          {
            kind: 'select-unit',
            filter: { controller: 'friendly' },
            bind: 'attacker',
            optional: false,
            effects: [
              {
                kind: 'attack-bound',
                target: 'attacker',
                optional: false,
                damageStat: 'remaining-hp',
              },
            ],
            forAttack: {},
          },
        ],
      },
    ],
  },
  unit: { friendlyAttackUsingRemainingHp: true },
});
