import { resolveSimulationInput, settle } from '../engine/advance.ts';
import { IllegalInput, type EngineInput, type GameState } from '../engine/model.ts';
import type { RandomSource } from '../host/session.ts';

export type DecisionInput = Extract<EngineInput, { type: 'decision' }>;
export type SimInput = Extract<EngineInput, { type: 'decision' | 'random' }>;

export function randomInput(
  state: GameState,
  rng: RandomSource,
): Extract<SimInput, { type: 'random' }> {
  const request = state.execution.random;
  if (!request) throw new Error('No random request');
  return {
    type: 'random',
    gameId: state.gameId,
    expectedRevision: state.revision,
    requestId: request.id,
    values: request.bounds.map(upper => rng(upper)),
  };
}

// A single option can still have many legal completions. In particular,
// ordering cards, naming a title and choosing a number are real decisions.
export function forcedInput(state: GameState): DecisionInput | undefined {
  const d = state.execution.decision;
  if (!d || d.options.length !== 1) return;
  const frame = state.execution.frames[0];
  if (
    frame?.kind === 'effect' &&
    (frame.effect.kind === 'name-card' || frame.effect.kind === 'choose-number')
  )
    return;
  const s = d.selection;
  if (s && (s.min !== s.max || s.disclose || s.budget || (s.max && s.cards.length !== 1))) return;
  return {
    type: 'decision',
    gameId: state.gameId,
    expectedRevision: state.revision,
    playerId: d.playerId,
    decisionId: d.id,
    optionId: d.options[0]!.id,
    selections: s?.max ? Array<string>(s.max).fill(s.cards[0]!) : [],
  };
}

// A proof may reject an instruction on observing a reveal, even if the
// hand and deck counts are unchanged. Never retain the journal in a node.
type ObserveFacts = (facts: Readonly<GameState['facts']>) => void;
function apply(state: GameState, input: SimInput, observeFacts?: ObserveFacts) {
  if (
    input.gameId !== state.gameId ||
    input.expectedRevision !== state.revision ||
    state.result ||
    (input.type === 'random' && input.values.some(n => !Number.isSafeInteger(n) || n < 0))
  )
    throw new IllegalInput();
  resolveSimulationInput(state, input);
  state.revision++;
  settle(state);
  observeFacts?.(state.facts);
  // Facts are used while an instruction resolves. No search node carries
  // a journal, and no speculative position is a checkpoint.
  state.facts = [];
}

// The engine contract is an acyclic tree of plain serializable records.
// Keep optional fields (including explicit undefined) and repeated references
// intact. Unlike a checkpoint roundtrip this needs no string or schema parse.
function copy<T>(value: T, seen: Map<object, unknown>): T {
  if (value === null || typeof value !== 'object') return value;
  const known = seen.get(value);
  if (known) return known as T;
  if (Array.isArray(value)) {
    const array: unknown[] = [];
    seen.set(value, array);
    for (const item of value) array.push(copy(item, seen));
    return array as T;
  }
  const object = {} as T;
  seen.set(value, object);
  for (const key of Object.keys(value) as (keyof T)[]) {
    const field = copy(value[key], seen);
    if (key === '__proto__')
      Object.defineProperty(object, key, {
        value: field,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    else object[key] = field;
  }
  return object;
}

// An authoritative branch can start halfway through an Exploit payment. The
// embedded checkpoint is restored on cancellation, so it must also be trimmed.
export function simulationCopy(previous: GameState): GameState {
  const state: GameState = copy({ ...previous, facts: [] }, new Map());
  if (state.playPayment) {
    const saved: GameState = JSON.parse(state.playPayment.rollback);
    if (saved.playPayment) throw new Error('Nested payment rollback');
    saved.facts = [];
    state.playPayment.rollback = JSON.stringify(saved);
  }
  return state;
}

// Trusted, typed, in-process inputs only. Never accept client commands here.
export function simStep(
  previous: GameState,
  input: SimInput,
  observeFacts?: ObserveFacts,
): GameState {
  const state = simulationCopy(previous);
  apply(state, input, observeFacts);
  return state;
}

// Branch only once for a chain of forced steps. The observer sees the state
// synchronously before each automatic input and must not retain or mutate it.
export function simulate(
  previous: GameState,
  input: SimInput,
  rng: RandomSource,
  observe?: (state: GameState, input: SimInput) => void,
  observeFacts?: ObserveFacts,
): GameState {
  const state = simStep(previous, input, observeFacts);
  for (let n = 0; n < 256; n++) {
    const next = state.execution.random ? randomInput(state, rng) : forcedInput(state);
    if (!next) return state;
    observe?.(state, next);
    apply(state, next, observeFacts);
  }
  throw new Error('Forced simulation chain exceeded 256 steps');
}
