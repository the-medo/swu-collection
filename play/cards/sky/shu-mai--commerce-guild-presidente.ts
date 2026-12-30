import { skyUnit } from './define.ts';

export const skyShuMaiCommerceGuildPresidente = skyUnit('shu-mai--commerce-guild-presidente', {
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [
        {
          kind: 'inherit',
          trait: 'Separatist',
          effects: [
            {
              kind: 'select-resources',
              player: 'self',
              exhausted: 'any',
              min: 1,
              max: 1,
              operation: 'ready',
            },
          ],
          repeat: true,
        },
      ],
    },
  ],
});
