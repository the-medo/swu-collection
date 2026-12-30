import { skyUnit } from './define.ts';

export const skyLeiaOrganaStrongInTheForce = skyUnit('leia-organa--strong-in-the-force', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'inherit',
          trait: 'Force',
          effects: [
            {
              kind: 'select-unit',
              filter: { nonLeader: true },
              bind: 'chosen',
              optional: false,
              effects: [
                { kind: 'on-unit', target: 'chosen', operation: { kind: 'return-to-hand' } },
              ],
            },
          ],
          another: true,
        },
      ],
    },
  ],
});
