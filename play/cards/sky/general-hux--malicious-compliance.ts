import { skyUnit } from './define.ts';

export const skyGeneralHuxMaliciousCompliance = skyUnit('general-hux--malicious-compliance', {
  constant: [
    {
      condition: { kind: 'controls-leader-trait', trait: 'First Order' },
      hp: 2,
      abilities: { keywords: ['Overwhelm'] },
    },
    {
      condition: {
        kind: 'units-at-least',
        filter: { controller: 'enemy', arena: 'ground' },
        amount: 1,
      },
      abilities: { cannotAttackBases: true },
    },
  ],
});
