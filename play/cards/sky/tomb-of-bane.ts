import { skyBase } from './define.ts';

export const skyTombOfBane = skyBase('tomb-of-bane', {
  triggers: [
    {
      id: 'action-start',
      timing: 'action-start',
      effects: [{ kind: 'search-deck', count: 8, filter: 'any', max: 1, destination: 'discard' }],
      condition: { kind: 'round', number: 1 },
      optional: true,
    },
  ],
});
