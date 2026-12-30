import type { UpgradeDefinition } from '../definition.ts';

export const ts26RexSDc17sThisShipIsGoingDown = {
  cardId: 'rex-s-dc-17s--this-ship-is-going-down',
  name: "Rex's DC-17s, This Ship is Going Down",
  kind: 'upgrade',
  aspects: ['Aggression', 'Heroism'],
  traits: ['Item', 'Weapon'],
  unique: true,
  cost: 3,
  token: false,
  modifiers: {
    power: 3,
    hp: 2,
  },
  attachTo: 'non-vehicle',
  grants: {
    triggers: [
      {
        id: 'enemy-readied',
        timing: 'enemy-readied',
        limit: 'once-per-round',
        condition: {
          kind: 'phase',
          phase: 'action',
        },
        effects: [
          {
            kind: 'on-unit',
            target: 'source',
            operation: {
              kind: 'ready',
            },
          },
        ],
      },
    ],
  },
} as const satisfies UpgradeDefinition;
