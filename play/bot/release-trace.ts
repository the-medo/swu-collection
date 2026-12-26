import { createHash } from 'node:crypto';
import { additions } from '../cards/release-1.6.ts';
import { createGame, type GameConfig, type GameState } from '../engine/index.ts';
import { stateDigest } from '../storage/integrity.ts';
import { drive } from './benchmark.ts';
import { seeded, shuffled } from './random.ts';
import { simStep, type SimInput } from './sim.ts';

// Independent of the tournament workload. Keep the 1.6 action set fixed even
// as later releases add cards. Only the local diagnostic uses these decks.
export function releaseTrace(
  initial: (config: GameConfig) => GameState = createGame,
  step: (state: GameState, input: SimInput) => GameState = simStep,
) {
  const ids = [
    ...additions.filter(c => c.kind !== 'leader').map(c => c.cardId),
    'director-krennic--architect-of-annihilation',
  ];
  const bases = ['command-center', 'echo-base', 'tarkintown', 'administrator-s-tower'];
  const trace = createHash('sha256');
  const played = new Set<string>();
  const games = 48;
  let inputs = 0;
  for (let i = 0; i < games; i++) {
    const rng = seeded(90001 + i),
      policy = seeded((90001 + i) * 17);
    const seat = (id: string, leader: string) => ({
      id,
      leader,
      base: bases[i % 4]!,
      deck: shuffled(ids, policy)
        .slice(0, 35)
        .map(cardId => ({ cardId, quantity: 1 })),
    });
    let state = initial({
      gameId: 'icons-ts-' + i,
      players: [
        seat('alice', 'darth-maul--mechanism-of-menace'),
        seat('bob', 'sabine-wren--galvanized-revolutionary'),
      ],
    });
    while (!state.result) {
      if (state.revision >= 1500) throw new Error('Unfinished release trace ' + state.gameId);
      const input = drive(state, rng, policy);
      if (input.type === 'decision') {
        const intent = state.execution.decision!.options.find(o => o.id === input.optionId)!.intent;
        if (intent.kind === 'play' || intent.kind === 'use-ability')
          played.add(state.cards[intent.card]!.cardId);
      }
      state = step(state, input);
      inputs++;
      // No payment cards in this fixed list. Exclude only the append-only
      // journal and compare all rule fields at every input, including chance.
      if (state.playPayment) throw new Error('Unexpected release payment');
      trace.update(stateDigest(JSON.stringify([input, { ...state, facts: [] }])));
    }
  }
  return { games, inputs, distinctPlaysAndAbilities: played.size, digest: trace.digest('hex') };
}

if (import.meta.main) console.log(JSON.stringify(releaseTrace()));
