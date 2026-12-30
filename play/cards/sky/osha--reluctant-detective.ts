import { skyUnit } from './define.ts';

export const skyOshaReluctantDetective = skyUnit('osha--reluctant-detective', {
  keywords: ['Ambush'],
  triggers: [
    {
      id: 'combat-ended',
      timing: 'combat-ended',
      effects: [{ kind: 'purge', effects: [{ kind: 'give-self-token', token: 'experience' }] }],
    },
  ],
});
