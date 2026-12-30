import { ic27Unit } from './define.ts';

export const ic27HanSoloGamblinMan = ic27Unit('han-solo--gamblin--man', {
  keywords: ['Saboteur'],
  triggers: [
    {
      id: 'played',
      timing: 'played',
      effects: [
        {
          kind: 'search-deck',
          count: 10,
          filter: 'any',
          max: 1,
          reveal: false,
          afterEvenIfEmpty: true,
          after: [
            {
              kind: 'discard-random-hand',
              player: 'self',
            },
          ],
        },
      ],
    },
  ],
});
