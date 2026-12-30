import { skyBase } from './define.ts';

export const skyCaretakerVillage = skyBase('caretaker-village', {
  triggers: [
    {
      id: 'action-start',
      timing: 'action-start',
      effects: [
        { kind: 'draw-cards', amount: 2 },
        {
          kind: 'inspect-zone',
          zone: 'hand',
          player: 'self',
          chooser: 'self',
          filter: {},
          min: 2,
          max: 2,
          bind: 'chosen',
          group: 'discards',
          effects: [{ kind: 'move-cards', group: 'discards', from: 'hand', to: 'discard' }],
        },
      ],
      condition: { kind: 'round', number: 1 },
    },
  ],
});
