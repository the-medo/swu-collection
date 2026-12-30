import { skyUnit } from './define.ts';

export const skySupportingUaTt = skyUnit('supporting-ua-tt', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'distribute',
          benefit: 'heal',
          amount: 5,
          filter: { controller: 'friendly' },
          bind: 'healed',
          effects: [],
        },
      ],
    },
  ],
});
