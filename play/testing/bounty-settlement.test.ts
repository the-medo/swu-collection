import { expect, test } from 'bun:test';
import { advance } from '../engine/advance.ts';
import { unitStats } from '../engine/attachments.ts';
import { decodeState, encodeState } from '../engine/checkpoint.ts';
import { choose, ids, position } from './helpers.ts';
import { scenario } from './scenario.ts';

const axe = 'axe-woves--accomplished-warrior';

for (const bounty of [false, true])
  test(`Jango attacking Kelleran resolves the power-count dependency (Bounty: ${bounty})`, () => {
    const p = position('jango-beq');
    p.players[0].ground = [{ card: 'jango-fett--renowned-bounty-hunter', ref: 'jango' }];
    p.players[1].ground = [{ card: 'kelleran-beq--where-are-the-others-', ref: 'beq' }];
    if (bounty) p.attachments = [{ card: 'wanted', unit: 'beq', owner: 'alice' }];
    const { state, refs } = scenario(p);
    const cmd = choose(state, i => i.kind === 'attack' && i.defender === refs.beq);
    const after = advance(state, cmd).state;
    expect(after.cards[refs.jango!]!.damage).toBe(3);
    expect(after.cards[refs.beq!]!.zone).toBe(bounty ? 'discard' : 'ground');
    if (!bounty) expect(after.cards[refs.beq!]!.damage).toBe(3);
    expect(after.cards[after.players.bob!.base]!.damage).toBe(bounty ? 1 : 0);
    expect(decodeState(encodeState(after))).toEqual(after);
  });

// Advantage contributes one HP through Axe's own constant until combat ends.
test('v8 §1.16.5: Advantage leaving defeats Axe before the next action', () => {
  const p = position('advantage-settlement');
  p.players[0].ground = [{ card: 'latts-razzi--deadly-whipmaster', ref: 'latts' }];
  p.players[1].ground = [{ card: axe, ref: 'axe' }];
  p.attachments = [
    { card: 'shield', unit: 'latts' },
    { card: 'advantage', unit: 'axe', ref: 'advantage' },
  ];
  const { state, refs } = scenario(p);
  expect(unitStats(state, state.cards[refs.axe!]!).hp).toBe(3);
  const cmd = choose(state, i => i.kind === 'attack' && i.defender === refs.axe);
  if (cmd.type !== 'decision') throw new Error('Expected attack');
  const { state: after, facts } = advance(state, cmd);
  expect(facts.filter(f => f.type === 'defeated').map(f => f.cards.at(-1)!.cardId)).toEqual([
    'shield',
    'advantage',
    axe,
  ]);
  expect(after.cards[refs.axe!]!.zone).toBe('discard');
  expect(after.cards[refs.advantage!]!.zone).toBe('set-aside');
  expect(after.execution.decision?.kind).toBe('action');
  expect(decodeState(encodeState(after))).toEqual(after);
  expect(advance(decodeState(encodeState(state)), cmd)).toEqual({ state: after, facts });
});

for (const engine of ['1.5.0', '1.6.0'] as const)
  for (const saboteur of [true, false])
    test(`${engine} Axe losing a Shield during ${saboteur ? 'combat' : 'Piercing Shot'}`, () => {
      const p = position();
      if (saboteur)
        p.players[0].leader = {
          card: 'fennec-shand--ready-for-war',
          deployedAs: 'unit',
          ref: 'fennec',
        };
      else {
        p.players[0].hand = [{ card: 'piercing-shot' }];
        p.players[0].resources = Array.from({ length: 3 }, () => ({ card: ids.marine }));
      }
      p.players[1].ground = [{ card: axe, ref: 'axe', damage: 2 }];
      p.attachments = [{ card: 'shield', unit: 'axe' }];
      const { state, refs } = scenario(p);
      state.versions.engine = engine;
      const before = saboteur ? state : advance(state, choose(state, 'play')).state;
      const { state: after, facts } = advance(
        before,
        choose(
          before,
          i =>
            (i.kind === 'attack' && i.defender === refs.axe) ||
            (i.kind === 'target' && i.card === refs.axe),
        ),
      );
      expect(after.cards[refs.axe!]!.zone).toBe('discard');
      const historical = engine === '1.5.0';
      expect(facts.some(f => f.type === 'damage')).toBe(historical);
      if (saboteur) expect(after.cards[refs.fennec!]!.damage).toBe(historical ? 2 : 0);
      else
        expect(
          facts.filter(f => f.type === 'damage' || f.type === 'defeated').map(f => f.type),
        ).toEqual(historical ? ['defeated', 'damage', 'defeated'] : ['defeated', 'defeated']);
    });
