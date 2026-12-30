import { skyUnit } from './define.ts';

export const skyAaylaSecuraLetItGuideYou = skyUnit('aayla-secura--let-it-guide-you', {
  triggers: [
    {
      id: 'attack',
      timing: 'attack',
      effects: [{ kind: 'next-play', filter: { kind: 'unit', trait: 'Jedi' }, ready: true }],
    },
  ],
});
