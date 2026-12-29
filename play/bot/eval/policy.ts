import { supply, observeInspection } from '../determinize.ts';
import { Projector } from '../../projection/projector.ts';
import type { GameView, ViewCommand, VisibleDecision } from '../../view/types.ts';
import { IllegalInput, type GameState } from '../../engine/model.ts';
import { disclosureComplete } from '../../view/disclosure.ts';
import { bundledCatalog } from '../../cards/catalog.ts';
import type { RandomSource } from '../../host/session.ts';
import type { Deck } from './decks.ts';
import { sha } from './storage.ts';

// Option and selection *positions* survive projection and determinization.
// Neither physical IDs nor HMAC handles are model features.
export type Move = { option: number; picks: number[]; namedCardId?: string; chosenNumber?: number };
export type SearchStats = {
  depth: number;
  visits?: number;
  worlds: number;
  proofMs: number;
  cutoff?: number | null;
};
export type Answer = {
  move: Move;
  // PUCT keeps actual root counts separate from its score-adjusted policy.
  policy: { move: Move; p: number; visits?: number }[];
  // Selected root Q, or the value prediction for a raw (zero-search) agent.
  value?: number;
  nodes?: number;
  reason?: string;
  search?: SearchStats;
};
export type Turn = {
  view: GameView & { decision: VisibleDecision };
  seat: string;
  seed: number;
  sample?: (rng: RandomSource) => GameState;
};
export type Setup = { seat: string; own: Deck; openList?: Deck };
export type Agent = {
  observe?: (view: GameView) => void;
  acted?: (view: GameView, move: Move) => void;
  // Only the trusted server-side determinizer is given a real game state.
  sample?: (authority: GameState, view: GameView, rng: RandomSource) => GameState;
  decide: (turn: Turn) => Answer;
};
export type Policy = { name: string; create: (setup: Setup) => Agent };
export const certain = (move: Move): Answer => ({ move, policy: [{ move, p: 1 }] });

export function command(view: GameView, move: Move): ViewCommand {
  const d = view.decision,
    option = d?.options[move.option];
  if (!d || !option || !Number.isInteger(move.option)) throw new IllegalInput();
  const selections = move.picks.map(i => {
    const card = d.selection?.cards[i];
    if (!Number.isInteger(i) || card === undefined) throw new IllegalInput();
    return card;
  });
  const s = d.selection;
  const decline = option.kind === 'decline-effect' && (s?.allocation || s?.disclose);
  if (decline && selections.length) throw new IllegalInput();
  if (s && !decline) {
    const unique = new Set(selections);
    if (
      selections.length < s.min ||
      selections.length > s.max ||
      (!s.allocation && unique.size !== selections.length) ||
      !disclosureComplete(s.disclose, selections)
    )
      throw new IllegalInput();
    if (
      s.budget &&
      selections.reduce((t, c) => t + (s.budget!.costs[c] ?? Infinity), 0) > s.budget.max
    )
      throw new IllegalInput();
    if (s.allocation)
      for (const card of unique) {
        const n = selections.filter(c => c === card).length;
        if (n > (s.allocation.limits[card] ?? 0) || n % (s.allocation.quantum ?? 1))
          throw new IllegalInput();
      }
  }
  if (
    (d.effect === 'name-card') !== (move.namedCardId !== undefined) ||
    (move.namedCardId !== undefined && !bundledCatalog.title(move.namedCardId)) ||
    (d.effect === 'choose-number') !== (move.chosenNumber !== undefined) ||
    (move.chosenNumber !== undefined &&
      (!Number.isSafeInteger(move.chosenNumber) || move.chosenNumber < 0))
  )
    throw new IllegalInput();
  return {
    gameId: view.gameId,
    epoch: view.epoch,
    expectedRevision: view.revision,
    decisionId: d.id,
    optionId: option.id,
    selections,
    ...(move.namedCardId !== undefined ? { namedCardId: move.namedCardId } : {}),
    ...(move.chosenNumber !== undefined ? { chosenNumber: move.chosenNumber } : {}),
  };
}

// Only the adapter needs per-command capabilities. Their values can
// change when a hidden trigger consumes a serial number. Give policies
// stable positions and keep the original handles for the host command.
export function policyView(view: GameView): GameView {
  const d = view.decision;
  return {
    ...view,
    revision: 0,
    events: view.events.map((e, i) => ({ ...e, id: 'event' + i })),
    scheduled: view.scheduled.map((e, i) => ({ ...e, id: 'scheduled' + i })),
    decision: d && {
      ...d,
      id: 'decision',
      options: d.options.map((o, i) => ({ ...o, id: 'option' + i })),
    },
  };
}

// Forced choices can still teach the acting seat something (for example
// a mandatory look at a hand with no selections). They skip policy inference.
export function observeDecision(agent: Agent, state: GameState, view: GameView) {
  agent.observe?.(policyView(view));
  if (view.decision?.inspectedCards.length && agent.sample)
    observeInspection(agent.sample, state, view);
}

export function decide(agent: Agent, state: GameState, seat: string, view: GameView, seed: number) {
  if (!view.decision || state.execution.decision?.playerId !== seat)
    throw new Error('Decision routed to wrong seat');
  const sample = agent.sample;
  const answer = agent.decide({
    view: policyView(view) as Turn['view'],
    seat,
    seed,
    ...(sample ? { sample: (rng: RandomSource) => supply(sample, state, view, rng) } : {}),
  });
  let mass = 0,
    chosen = false;
  for (const item of answer.policy) {
    if (!Number.isFinite(item.p) || item.p < 0) throw new Error('Invalid policy mass');
    command(view, item.move);
    mass += item.p;
    if (item.p > 0 && JSON.stringify(item.move) === JSON.stringify(answer.move)) chosen = true;
  }
  if (Math.abs(mass - 1) > 1e-8 || !chosen) throw new Error('Invalid action distribution');
  return answer;
}
export function projector(gameId: string, seat: string, seed: number) {
  return new Projector(
    gameId,
    { role: 'player', playerId: seat },
    sha('offline/' + gameId + '/' + seed + '/' + seat),
  );
}
