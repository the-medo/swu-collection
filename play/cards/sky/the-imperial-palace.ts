import { skyBase } from './define.ts';

export const skyTheImperialPalace = skyBase('the-imperial-palace', {
  triggers: [
    {
      id: 'action-start',
      timing: 'action-start',
      effects: [{ kind: 'draw-cards', amount: 1, player: 'each' }],
      condition: { kind: 'round', number: 1 },
    },
  ],
});
