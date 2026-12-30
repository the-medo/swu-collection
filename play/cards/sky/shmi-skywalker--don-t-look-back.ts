import { skyUnit } from './define.ts';

export const skyShmiSkywalkerDonTLookBack = skyUnit('shmi-skywalker--don-t-look-back', {
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'inherit',
          trait: 'Force',
          effects: [{ kind: 'search-deck', count: 5, filter: 'unit', max: 1, trait: 'Force' }],
        },
      ],
    },
  ],
});
