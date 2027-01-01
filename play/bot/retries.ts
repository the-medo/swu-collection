import type { GameView } from '../view/types.ts';
import type { GameState } from '../engine/model.ts';
import type { Move } from './eval/policy.ts';

// Rollback reissues decision capabilities, but preserves menu order. A play
// option includes its target and mode. Declining a discard ignores the dummy
// card required by that prompt. Exploit pays a set, not a permutation.
export function paymentKey(kind: string, m: Move) {
  return JSON.stringify([
    m.option,
    kind === 'decline-effect' ? [] : [...m.picks].sort((a, b) => a - b),
    m.namedCardId,
    m.chosenNumber,
  ]);
}

// Compare only what this seat sees, without journal, revision or prompt IDs.
// Opaque card handles stay stable for a card in the same visible zone.
function position(v: GameView) {
  const d = v.decision;
  return JSON.stringify([
    v.gameId,
    v.epoch,
    v.phase,
    v.round,
    v.activePlayer,
    v.initiative,
    v.players,
    v.cards,
    v.privateDeckTop,
    v.scheduled.map(({ id, ...effect }) => effect),
    d?.kind,
    d?.effect,
    d?.source,
    d?.selection,
    d?.options.map(({ id, ...option }) => option),
  ]);
}

type Branch = { failed: Set<string>; next: Map<string, Branch> };
const branch = (): Branch => ({ failed: new Set(), next: new Map() });

export class FailedPlays {
  private root = branch();
  private node = this.root;
  private start?: GameView;
  private path: { parent: Branch; key: string; alternative: boolean; view: GameView }[] = [];
  private offered?: Move[];
  private cursor = 0;
  constructor(private readonly seat: string) {}

  get avoid() {
    return this.node.failed;
  }
  get pending() {
    return this.path.length > 0;
  }
  // Follow the same declaration through a proof or a sampled payment.
  // Never write a hypothetical failure into the actual seat's history.
  continuations(revision: number) {
    if (!this.node.next.size) return;
    const root = this.node;
    const menus = new WeakMap<GameState, Branch>();
    return {
      follow(s: GameState, move: Move, after: GameState) {
        const frame = after.execution.frames[0];
        if (!after.playPayment && !(frame?.kind === 'effect' && frame.effect.kind === 'play-card'))
          return;
        const node = s.revision === revision ? root : menus.get(s);
        const kind = s.execution.decision!.options[move.option]!.intent.kind;
        const child = node?.next.get(paymentKey(kind, move));
        if (child) menus.set(after, child);
      },
      avoid: (s: GameState) => menus.get(s)?.failed,
    };
  }
  offer(moves: Move[]) {
    if (this.pending) this.offered = moves;
  }
  private clear() {
    this.node = this.root = branch();
    this.start = this.offered = undefined;
    this.path = [];
  }

  observe(view: GameView) {
    if (!this.start) return;
    if (!this.pending) {
      if (position(this.start) !== position(view)) this.clear();
      return;
    }
    const events = view.events.slice(this.cursor);
    this.cursor = view.events.length;
    if (events.some(e => e.type === 'play-cancelled' && e.actor === this.seat)) {
      const current = position(view);
      // A costless play-card action rolls back to its activating action menu;
      // a costed ability (such as Dooku) rolls back to its nested play prompt.
      const rollback = this.path.findIndex(step => position(step.view) === current);
      if (rollback < 0) return this.clear();
      if (rollback > 0) {
        this.root = this.path[rollback]!.parent;
        this.start = this.path[rollback]!.view;
      }
      // Propagate failure through forced/exhausted prompts only. A second
      // payment or a different target must remain available on a retry.
      for (const step of this.path.slice(rollback).reverse()) {
        step.parent.failed.add(step.key);
        if (step.alternative) break;
      }
      this.node = this.root;
      this.path = [];
    } else if (
      view.result ||
      view.decision?.kind === 'action' ||
      events.some(e => e.type === 'played')
    ) {
      this.clear();
    }
  }

  // Training can sample a move other than the teacher's recommendation.
  // Record only the committed move, including any intervening forced steps.
  acted(view: GameView, move: Move) {
    const d = view.decision!;
    const kind = d.options[move.option]!.kind;
    const keyOf = (m: Move) => paymentKey(d.options[m.option]!.kind, m);
    if (!this.pending) {
      if (kind !== 'play' && kind !== 'use-ability') {
        if (this.start) this.clear();
        return;
      }
      this.start = view;
      this.cursor = view.events.length;
    }
    const key = keyOf(move);
    const alternative = !!this.offered?.some(m => keyOf(m) !== key);
    this.offered = undefined;
    this.path.push({ parent: this.node, key, alternative, view });
    if (!this.node.next.has(key)) this.node.next.set(key, branch());
    this.node = this.node.next.get(key)!;
  }
}
