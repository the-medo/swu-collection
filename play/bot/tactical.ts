import type { GameState } from '../engine/model.ts';
import { opponent } from '../engine/state.ts';
import { isUnit } from '../engine/attachments.ts';
import { simulate } from './sim.ts';
import { seeded } from './random.ts';
import { describe } from './profile.ts';
import { excluded, input, options, type Choice, type Context } from './moves.ts';
import { combat, life } from './evaluate.ts';

export type Proof = {
  win?: Choice;
  unsafe: Set<Choice>;
  uncertain: Set<Choice>;
  cancelled: Set<Choice>;
  pending: Set<Choice>;
  nodes: number;
};

function live(s: GameState, actor: string, choice: Choice, visibleOnly: boolean) {
  const i = choice.intent,
    goal = life(s, opponent(s, actor));
  if (i.kind === 'attack') {
    const a = combat(s, s.cards[i.attacker]!);
    const target = s.cards[i.defender]!;
    if (target.zone === 'base') return a.attack >= goal || (goal <= a.attack + 4 && a.engine);
    return (a.overwhelm && a.attack >= goal) || (a.engine && goal <= 5);
  }
  if (i.kind === 'use-ability') {
    const c = s.cards[i.card]!;
    if (visibleOnly && ['deck', 'hand', 'resources'].includes(c.zone)) return false;
    return goal <= 8 || describe(c.cardId).blast >= goal;
  }
  if (i.kind === 'play') {
    const c = s.cards[i.card]!;
    if (visibleOnly && ['deck', 'hand', 'resources'].includes(c.zone)) return false;
    const f = describe(c.cardId);
    return (
      f.blast >= goal ||
      (goal <= 8 && (f.attack || f.ambush || f.onPlay || f.exploit || f.kind === 'event'))
    );
  }
  return false;
}
// Risk in a sampled world is not a public proof. Even if a mill, draw
// or optional trigger can save us in some samples, a reply that finishes
// the game immediately in another one is important evidence at the root.
export function exposed(s: GameState, seat: string) {
  const enemy = opponent(s, seat),
    d = s.execution.decision;
  if (s.result) return s.result.winner === enemy;
  if (d?.kind !== 'action' || d.playerId !== enemy) return false;
  const hp = life(s, seat);
  for (const [option, { intent: i }] of d.options.entries()) {
    if (
      i.kind !== 'attack' ||
      i.defender !== s.players[seat]!.base ||
      combat(s, s.cards[i.attacker]!).attack < hp
    )
      continue;
    const after = simulate(s, input(s, { option, picks: [] }), seeded(912));
    if (after.result?.winner === enemy) return true;
  }
  return false;
}

// A face attack can rely on a favorable, unseen on-attack reveal to
// remove an enemy attacker. Prefer a trade that covers the threat with
// combat damage alone. This is a risk preference, never a proof of safety.
export function coversAttacker(s: GameState, choice: Choice, seat: string) {
  const i = choice.intent;
  if (i.kind !== 'attack' || !isUnit(s, s.cards[i.defender]!)) return false;
  const u = combat(s, s.cards[i.attacker]!),
    v = combat(s, s.cards[i.defender]!);
  return (
    v.ready && v.base && v.attack >= life(s, seat) && u.attack >= v.hp && (!v.shield || u.saboteur)
  );
}
function threshold(s: GameState, actor: string) {
  let n = 5,
    total = 0;
  for (const id of [...s.ground, ...s.space]) {
    const c = s.cards[id]!;
    if (c.controller !== actor || c.exhausted || !isUnit(s, c)) continue;
    const u = combat(s, c);
    n = Math.max(n, u.attack + (u.engine ? 4 : 0));
    if (u.base) total += u.attack;
  }
  return { peak: n, total };
}

// This proves a line in the public position, never that a private response
// is impossible. A chance request, unknown draw, inspection or intervening
// enemy choice disqualifies the proof. Only the search models those replies.
export function tactical(s: GameState, choices: Choice[], ctx: Context, budget = 28): Proof {
  const out: Proof = {
    unsafe: new Set(),
    uncertain: new Set(),
    cancelled: new Set(),
    pending: new Set(choices.filter(c => s.playPayment || c.intent.kind === 'play')),
    nodes: 0,
  };
  const d = s.execution.decision!;
  if (ctx.avoid.size || ctx.continuations) {
    for (const c of choices) if (excluded(s, ctx, c)) out.cancelled.add(c);
    choices = choices.filter(c => !out.cancelled.has(c));
    if (!choices.length) return out;
  }
  if (s.phase !== 'action' || d.playerId !== ctx.seat) return out;
  const foe = opponent(s, ctx.seat);
  const ownLife = life(s, ctx.seat),
    enemyLife = life(s, foe);
  const enemy = threshold(s, foe),
    own = threshold(s, ctx.seat);
  const urgent = ownLife <= enemy.peak;
  const claimRisk = ownLife <= enemy.total && !s.initiative.claimed && d.kind === 'action';
  if (
    !urgent &&
    !claimRisk &&
    enemyLife > Math.max(9, own.peak, s.initiative.claimed ? own.total : 0) &&
    choices[0]!.rank < 8
  )
    return out;
  const run = (pos: GameState, c: Choice, who: string) => {
    if (out.nodes >= budget) return;
    const hidden = opponent(pos, who);
    let chance = false;
    let replacement = false;
    let cancelled = false;
    const after = simulate(
      pos,
      input(pos, c.move),
      seeded(912),
      (_, i) => {
        if (i.type === 'random') chance = true;
      },
      facts => {
        if (facts.some(f => f.type === 'play-cancelled' && f.actor === who)) cancelled = true;
        if (facts.some(f => f.type === 'resourced' && f.actor === ctx.seat && f.amount === 1))
          replacement = true;
        if (
          facts.some(f => {
            if (f.type !== 'shown' && f.type !== 'revealed')
              return ['looked-at', 'searched', 'shuffled', 'drawn'].includes(f.type);
            // Declaring our own card for payment or Plot may be public,
            // but the bot already knew it before the first forced step.
            return f.cards.some(ref => {
              const before = pos.cards[ref.instanceId];
              return (
                !before ||
                before.zone === 'deck' ||
                ((before.zone === 'hand' || before.zone === 'resources') &&
                  before.controller !== ctx.seat)
              );
            });
          })
        )
          chance = true;
      },
    );
    out.nodes++;
    // A rollback gives the same player another turn at the same decision.
    // Neither that turn nor an unpaid declaration proves a defense.
    if (cancelled) {
      if (pos === s) out.cancelled.add(c);
      return;
    }
    ctx.continuations?.follow(pos, c.move, after);
    if (pos === s && !after.playPayment) out.pending.delete(c);
    if (
      chance ||
      pos.round !== after.round ||
      pos.players[hidden]!.hand.length !== after.players[hidden]!.hand.length ||
      pos.seats.some(id => {
        const deck = pos.players[id]!.deck;
        const removed = deck.length - after.players[id]!.deck.length;
        if (!removed) return false;
        // A Plot resource replacement is deterministic when the owner
        // knows every remaining card has the same face. A sample alone
        // cannot establish this for an opposing deck.
        return (
          id !== ctx.seat ||
          removed !== 1 ||
          !replacement ||
          deck.some(card => pos.cards[card]!.cardId !== pos.cards[deck[0]!]!.cardId)
        );
      })
    ) {
      if (pos === s) out.uncertain.add(c);
      return;
    }
    return after;
  };
  // Once the opponent has claimed, several modest attacks can finish
  // a base without an intervening action. Recheck the actual offers after
  // every swing. Never sum printed power as proof, even for a token swarm.
  function volley(pos: GameState, who: string, moves: Choice[]): Choice | undefined {
    const goal = pos.players[opponent(pos, who)]!.base;
    let first: Choice | undefined;
    while (
      pos.initiative.claimed &&
      pos.initiative.holder !== who &&
      pos.execution.decision?.playerId === who &&
      pos.execution.decision.kind === 'action' &&
      out.nodes < budget
    ) {
      const choice = moves.find(({ intent: i }) => i.kind === 'attack' && i.defender === goal);
      if (!choice) return;
      first ??= choice;
      const next = run(pos, choice, who);
      if (!next) return;
      if (next.result) return next.result.winner === who ? first : undefined;
      if (next.execution.decision?.kind !== 'action' || next.execution.decision.playerId !== who)
        return;
      pos = next;
      moves = options(pos, ctx);
    }
  }
  function winning(pos: GameState, who: string, depth: number, visibleOnly: boolean): boolean {
    if (pos.result) return pos.result.winner === who;
    const dec = pos.execution.decision,
      frame = pos.execution.frames[0];
    if (
      !dec ||
      dec.playerId !== who ||
      depth === 0 ||
      out.nodes >= budget ||
      frame?.kind === 'search' ||
      frame?.kind === 'zone-inspection' ||
      frame?.kind === 'zone-search' ||
      frame?.kind === 'arrange-deck' ||
      (frame?.kind === 'effect' && ['name-card', 'choose-number'].includes(frame.effect.kind))
    )
      return false;
    if (dec.kind === 'action' && depth < 4) return false;
    const actions = options(pos, ctx);
    for (const c of dec.kind === 'action'
      ? actions.filter(c => live(pos, who, c, visibleOnly))
      : actions.slice(0, 4)) {
      const next = run(pos, c, who);
      if (next && winning(next, who, depth - 1, visibleOnly)) return true;
      if (out.nodes >= budget) break;
    }
    return false;
  }
  if (s.initiative.claimed && d.kind === 'action' && own.total >= enemyLife) {
    const first = volley(s, ctx.seat, choices);
    if (first) {
      out.win = first;
      return out;
    }
  }
  const swept = new Map<Choice, GameState | undefined>();
  for (const c of choices) {
    if (d.kind === 'action' && !live(s, ctx.seat, c, false)) continue;
    const next = run(s, c, ctx.seat);
    swept.set(c, next);
    if (next && winning(next, ctx.seat, 3, false)) {
      out.win = c;
      return out;
    }
    if (out.nodes >= budget) break;
  }
  if (claimRisk) {
    const claim = choices.find(c => c.intent.kind === 'take-initiative');
    if (claim) {
      const next = run(s, claim, ctx.seat);
      swept.set(claim, next);
      if (next?.execution.decision?.kind === 'action' && volley(next, foe, options(next, ctx)))
        out.unsafe.add(claim);
    }
  }
  if (urgent)
    for (const c of choices) {
      if (out.nodes >= budget) break;
      const next = swept.has(c) ? swept.get(c) : run(s, c, ctx.seat);
      swept.set(c, next);
      if (next && winning(next, foe, 4, true)) out.unsafe.add(c);
    }
  // After an intervening action a proof needs every reply. A hidden
  // hand or resource could supply a defense absent in this sample.
  // Let search compare those lines across worlds.
  if (enemyLife <= 10 && d.kind === 'action')
    for (const c of choices) {
      if (out.nodes >= budget) break;
      if (out.unsafe.has(c) || c.intent.kind === 'pass' || c.intent.kind === 'take-initiative')
        continue;
      const next = swept.has(c) ? swept.get(c) : run(s, c, ctx.seat);
      if (!next || next.execution.decision?.kind !== 'action') continue;
      if (next.execution.decision.playerId === ctx.seat) {
        if (winning(next, ctx.seat, 4, false)) {
          out.win = c;
          break;
        }
        continue;
      }
      const defender = next.players[foe]!;
      if (defender.hand.length || defender.resources.length) continue;
      const replies = options(next, ctx, Infinity);
      if (
        replies.some(({ intent: i }) => i.kind === 'play' && next.cards[i.card]!.zone !== 'discard')
      )
        continue;
      if (!replies.length || out.nodes + 2 * replies.length > budget) continue;
      const proven = replies.every(reply => {
        const response = run(next, reply, foe);
        return response !== undefined && winning(response, ctx.seat, 4, false);
      });
      if (proven) {
        out.win = c;
        break;
      }
    }
  // Check direct losses first. Spend only remaining proof work testing
  // whether *every* target in an unfinished play gives away lethal.
  if (urgent && !out.win)
    for (const [c, next] of swept) {
      if (out.nodes >= budget) break;
      if (!next) continue;
      const prompt = next.execution.decision;
      if (
        prompt?.playerId === ctx.seat &&
        !prompt.selection &&
        out.nodes + 2 * prompt.options.length <= budget &&
        prompt.options.every(o => o.intent.kind === 'target') &&
        prompt.options.every(({ intent }, option) => {
          const end = run(next, { intent, move: { option, picks: [] }, rank: 0 }, ctx.seat);
          return !!end && winning(end, foe, 4, true);
        })
      )
        out.unsafe.add(c);
    }
  return out;
}
