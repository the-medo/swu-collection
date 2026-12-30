import { skyUnit } from './define.ts';

export const skyRoseTicoISavedYouDummy = skyUnit('rose-tico--i-saved-you--dummy', {
  bolster: 2,
  triggers: [
    { id: 'played', timing: 'played', effects: [{ kind: 'blank-next-event', player: 'enemy' }] },
    {
      id: 'defeated',
      timing: 'defeated',
      effects: [{ kind: 'blank-next-event', player: 'enemy' }],
    },
  ],
});
