import { expect, test } from 'bun:test';
import { verifyHistory, type History } from '../history/records.ts';
import { encodeState } from '../engine/checkpoint.ts';
import { stateDigest } from '../storage/integrity.ts';
import { Projector } from '../projection/projector.ts';
import {
  board,
  choose,
  ids,
  play,
  resume,
  scenario,
  step,
  use,
} from './early-set-completion-helpers.ts';
import { gameWith } from './ic27-helpers.ts';
import history from './fixtures/replay-compatibility/1.5.0.json';

// Recorded with the 85bf5564 engine before changing the catalog. This play
// uses retired preview identities and the pre-1.6 hand-to-deck fact format.
test('the 1.5.0 Kreia journal replays with the original IC27 identities and every recorded hash', () => {
  const { state } = verifyHistory(history as History);
  expect(state.versions.engine).toBe('1.5.0');
  expect(state.cards[state.players.alice!.deck[0]!]!.cardId).toBe('kaydel-connix--keep-going');
  expect(state.cards[state.players.alice!.deck.at(-1)!]!.cardId).toBe('rose--in-the-fight');
  expect(stateDigest(encodeState(state))).toBe(history.stateHash);
  for (const viewer of [{ role: 'spectator' }, { role: 'player', playerId: 'bob' }] as const) {
    const view = new Projector(state.gameId, viewer).project(state);
    expect(view.events.filter(e => e.type === 'put-on-deck').map(e => e.cards.length)).toEqual([
      1, 1,
    ]);
  }
  expect(stateDigest(encodeState(state))).toBe(history.stateHash);
});

test.each(['kreia', 'leia'])(
  '%s keeps hand-to-deck identities private for both destinations',
  source => {
    const [first, second] = [ids.fighter, ids.trooper].map(card => {
      const p = source === 'kreia' ? board('kreia-s-whispers') : gameWith(8);
      p.players[0].deck![0] = { card, ref: 'top' };
      const { state, refs: r } = scenario(p);
      let s = source === 'kreia' ? play(state, r.card!) : use(state, r.card!);
      resume(s, choose(s, 'accept-effect', [r.top!]));
      s = step(s, 'accept-effect', [r.top!]);
      if (source === 'kreia') s = step(s, 'accept-effect', [s.players.alice!.hand[0]!]);
      else s = step(s, i => i.kind === 'choose-mode' && i.mode === 'deck-bottom');
      const view = new Projector(
        s.gameId,
        { role: 'player', playerId: 'alice' },
        'a'.repeat(32),
      ).project(s);
      expect(
        view.events.some(e => e.type === 'put-on-deck' && e.cards.some(c => c.cardId === card)),
      ).toBe(true);
      return s;
    });
    for (const viewer of [{ role: 'spectator' }, { role: 'player', playerId: 'bob' }] as const) {
      const a = new Projector(first!.gameId, viewer, 'b'.repeat(32)).project(first!);
      const b = new Projector(second!.gameId, viewer, 'b'.repeat(32)).project(second!);
      expect(a.events.filter(e => e.type === 'put-on-deck').map(e => e.cards.length)).toEqual(
        source === 'kreia' ? [1, 1] : [1],
      );
      expect(a).toEqual(b);
    }
  },
);
