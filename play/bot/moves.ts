import type { Decision, Frame, GameState, Intent, CardInstance } from '../engine/model.ts';
import { resourcePayment } from '../engine/resource-payment.ts';
import { spendingPower } from '../engine/credits.ts';
import { deployCondition } from '../engine/abilities.ts';
import { effectiveAbilities } from '../engine/effective-abilities.ts';
import { damageIsUnpreventable } from '../engine/damage.ts';
import { withQueries } from '../engine/queries.ts';
import { bundledCatalog, cardDefinition } from '../cards/catalog.ts';
import { activeLasting } from '../engine/lasting.ts';
import { attachedUpgrades, isUnit, unitStats } from '../engine/attachments.ts';
import { opponent } from '../engine/state.ts';
import { complete, descending, type Selection } from './eval/choices.ts';
import type { Move } from './eval/policy.ts';
import type { DecisionInput } from './sim.ts';
import { describe, mulligan, plan, resourceOrder, type Profile } from './profile.ts';
import { combat, life, material } from './evaluate.ts';
import { paymentKey, type FailedPlays } from './retries.ts';

export type Context = {
  seat: string;
  profile: Profile;
  names: string[];
  // Failed completions of the current menu, never a blacklist of card titles.
  avoid: ReadonlySet<string>;
  continuations?: ReturnType<FailedPlays['continuations']>;
  knownTop?: string;
  rootRevision?: number;
  regroup?: boolean;
};
export type Choice = { move: Move; intent: Intent; rank: number };

export function excluded(s: GameState, ctx: Context, { move, intent }: Choice) {
  const mask = ctx.rootRevision === s.revision ? ctx.avoid : ctx.continuations?.avoid(s);
  return (
    !!mask?.size &&
    s.execution.decision?.playerId === ctx.seat &&
    mask.has(paymentKey(intent.kind, move))
  );
}

// Group equally ranked attacks by copies and alternative payments
// for the same leader action. Keep different combat matchups separate
// unless repeated targets occupy most of the shortlist.
export function rootChoices(s: GameState, choices: Choice[], limit: number) {
  const d = s.execution.decision!;
  const top = choices.slice(0, limit);
  if (d.kind !== 'action' || choices.length <= limit) return top;
  const { leader, base } = s.players[d.playerId]!;
  const grid =
    top.filter(({ intent: i }) => i.kind === 'attack' && s.cards[i.defender]!.zone !== 'base')
      .length >
    limit / 2;
  // Keep different enemy targets for disruptive upgrades. Group
  // placements only if the entire menu is abilities or friendly buffs.
  const targets = top.every(
    ({ intent: i }) =>
      i.kind === 'use-ability' ||
      (i.kind === 'play' && i.target && s.cards[i.target]!.controller === d.playerId),
  );
  const seen = new Set<string>();
  const first = top.filter(({ intent: i, rank }) => {
    const keys: string[] = [];
    if (i.kind === 'attack') {
      const attacker = s.cards[i.attacker]!,
        target = s.cards[i.defender]!;
      keys.push(attacker.cardId + '/' + target.cardId + '/' + rank);
      if (grid && target.zone !== 'base') keys.push(i.attacker);
    } else if (i.kind === 'use-ability' && i.card === leader) keys.push('leader/' + i.abilityId);
    if (targets && i.kind === 'play' && i.target) keys.push('play/' + s.cards[i.card]!.cardId);
    if (keys.some(k => seen.has(k))) return false;
    for (const k of keys) seen.add(k);
    return true;
  });
  if (first.length === limit) return top;

  // Protect strategic alternatives from the safe pool. Rank still
  // decides which copy, payment or target represents each action.
  const reserved = new Map<string, Choice>();
  let titles = 0;
  for (const c of choices) {
    const i = c.intent;
    let key: string | undefined;
    if (i.kind === 'pass' || i.kind === 'take-initiative') key = i.kind;
    if (i.kind === 'use-ability' && i.card === leader) key = 'leader/' + i.abilityId;
    if (i.kind === 'use-ability' && i.card === base) key = 'base-action';
    if (i.kind === 'attack') key = s.cards[i.defender]!.zone === 'base' ? 'base' : 'unit';
    if (i.kind === 'play') {
      const card = s.cards[i.card]!;
      if (card.zone === 'hand' && titles < Math.floor(limit / 3)) {
        key = 'hand/' + card.cardId;
        if (!reserved.has(key)) titles++;
      }
      if (card.zone === 'resources') key = 'resource-play';
    }
    if (key && !reserved.has(key)) reserved.set(key, c);
  }
  const selected = new Set<Choice>();
  for (const c of [...reserved.values(), ...first, ...top]) {
    if (selected.size === limit) break;
    selected.add(c);
  }
  return choices.filter(c => selected.has(c));
}

export function input(s: GameState, move: Move): DecisionInput {
  const d = s.execution.decision!;
  return {
    type: 'decision',
    gameId: s.gameId,
    playerId: d.playerId,
    expectedRevision: s.revision,
    decisionId: d.id,
    optionId: d.options[move.option]!.id,
    selections: move.picks.map(i => d.selection!.cards[i]!),
    ...(move.namedCardId !== undefined ? { namedCardId: move.namedCardId } : {}),
    ...(move.chosenNumber !== undefined ? { chosenNumber: move.chosenNumber } : {}),
  };
}

function valuation(s: GameState, c: CardInstance) {
  if (isUnit(s, c)) return material(combat(s, c));
  const f = describe(c.cardId);
  return f.cost + Number(f.removal) + Number(f.draw) + Number(!!f.arena);
}

export function combinations(
  s: Selection,
  order: number[],
  want: number,
  limit = 8,
  interchangeable = false,
  split?: number[],
) {
  const found = new Map<string, number[]>();
  function remember(picked: number[] | undefined) {
    if (!picked) return;
    const key = picked
      .slice()
      .sort((a, b) => a - b)
      .join(',');
    if (!found.has(key) && found.size < limit) found.set(key, picked);
  }
  const add = (preference: number[], amount: number) => remember(complete(s, preference, amount));
  add(order, want);
  remember(split);
  if (s.min !== s.max) {
    add(order, s.min);
    add(order, s.max);
  }
  if (!interchangeable) {
    for (let i = 1; i < Math.min(order.length, limit) && found.size < limit; i++) {
      const alternative = [...order.slice(i), ...order.slice(0, i)];
      add(alternative, want || s.max);
      if (s.max > s.min + 1) add(alternative, Math.max(1, s.min));
    }
  }
  return [...found.values()];
}

// Pack the most exact kills first, then spend any remainder in the
// usual priority order. A recipient assigning indirect damage instead
// gets a split that keeps each of their units alive when possible.
function damageSplit(s: GameState, d: Decision, frame: Frame, q: Selection, order: number[]) {
  if (frame.kind !== 'allocate-damage' && frame.kind !== 'allocate-indirect') return;
  if (!q.allocation || (q.allocation.quantum ?? 1) !== 1 || order.length < 2) return;
  const defend = frame.kind === 'allocate-indirect' && frame.recipient === d.playerId;
  const bypass = frame.kind === 'allocate-indirect' || damageIsUnpreventable(s, frame.source);
  const limits = { ...q.allocation.limits };
  const targets = order.flatMap(i => {
    const c = s.cards[q.cards[i]!]!;
    if (c.zone === 'base' || (c.controller === d.playerId) !== defend) return [];
    const { hp, shield } = combat(s, c);
    return shield && !bypass ? [] : [{ i, hp }];
  });
  if (!defend) targets.sort((a, b) => a.hp - b.hp);
  const picks: number[] = [];
  function add(i: number, amount: number) {
    const id = q.cards[i]!;
    const n = Math.min(amount, limits[id]!, q.max - picks.length);
    for (let j = 0; j < n; j++) picks.push(i);
    limits[id] = limits[id]! - n;
  }
  for (const { i, hp } of targets) {
    if (defend) add(i, Math.max(0, hp - 1));
    else if (picks.length + hp <= q.max && hp <= limits[q.cards[i]!]!) add(i, hp);
  }
  if (defend) {
    const base = q.cards.indexOf(s.players[d.playerId]!.base);
    if (base >= 0) add(base, Math.max(0, life(s, d.playerId) - 1));
  } else {
    if (!picks.length) return;
    if (picks.length >= q.min) return picks;
    // Spend mandatory excess on surviving enemies before overkill.
    // A friendly unit can rank above both in the generic damage order.
    const enemies = order.filter(i => s.cards[q.cards[i]!]!.controller !== d.playerId);
    for (const i of enemies) if (!picks.includes(i)) add(i, q.max);
    for (const i of enemies) add(i, q.max);
  }
  for (const i of order) add(i, q.max);
  if (picks.length === q.max) return picks;
}

function resource(s: GameState, ctx: Context, d: Decision, q: Selection) {
  const who = d.playerId,
    player = s.players[who]!,
    n = player.resources.length;
  const ids = q.cards.map(id => s.cards[id]!.cardId);
  const own = who === ctx.seat;
  const board = new Set(
    [...s.ground, ...s.space]
      .map(id => s.cards[id]!)
      .filter(c => c.controller === who)
      .map(c => describe(c.cardId).name),
  );
  const order = own
    ? resourceOrder(ctx.profile, ids, n + q.max, board)
    : descending(ids, id => describe(id).cost);
  const target = own ? ctx.profile.target : 7;
  const big = own && ids.some(id => plan(ctx.profile, id).price === n + 1);
  const grow = n < target || (big && ids.length >= 2) || ids.length > 5;
  // A simulated transition through regroup follows the deck plan. At
  // our actual prompt compare the alternatives on common sampled worlds.
  if (!own || (ctx.rootRevision !== undefined && s.revision !== ctx.rootRevision))
    return [order.slice(0, grow ? q.max : q.min)];
  if (s.phase === 'setup' && q.min === 2) {
    const pairs = [];
    for (const [i, a] of order.entries())
      for (let j = i + 1; j < order.length; j++) pairs.push({ picks: [a, order[j]!], rank: i + j });
    const seen = new Set<string>();
    const unique: number[][] = [];
    for (const { picks } of pairs.sort((a, b) => a.rank - b.rank)) {
      const key = picks
        .map(i => ids[i]!)
        .sort()
        .join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(picks);
      if (unique.length === 8) break;
    }
    return unique;
  }
  const singles: number[][] = [];
  for (const i of order) {
    if (singles.some(([j]) => ids[j!] === ids[i])) continue;
    singles.push([i]);
    if (singles.length === 5) break;
  }
  if (n >= 4 || !q.max) {
    if (grow) singles.push([]);
    else singles.unshift([]);
  }
  return singles;
}

function selection(s: GameState, d: Decision, frame: Frame, ctx: Context) {
  const q = d.selection;
  if (!q) return [[]];
  if (d.kind === 'resource') return resource(s, ctx, d, q);
  const payment =
    frame.kind.endsWith('payment') ||
    frame.kind === 'unit-tax' ||
    frame.kind === 'replacement-play-discard';
  const damage =
    frame.kind === 'allocate-damage' ||
    frame.kind === 'allocate-indirect' ||
    (frame.kind === 'allocate-benefit' && frame.effect.benefit === 'damage');
  const order = descending(q.cards, id => {
    const c = s.cards[id]!,
      active = c.controller === d.playerId;
    if (damage) {
      if (c.zone === 'base') return active ? (life(s, d.playerId) > 10 ? 3 : -8) : 9;
      const stats = unitStats(s, c);
      const hp = stats.hp - c.damage;
      return active ? (hp > q.max ? 5 : -stats.power) : stats.power - hp + (hp <= q.max ? 6 : 0);
    }
    const f = describe(c.cardId);
    if (frame.kind === 'arrange-deck') return f.cost - (f.arena ? 2 : 0);
    if (frame.kind === 'plot-reveal') return 10 - f.cost + Number(f.attack) * 3;
    if (payment) return -valuation(s, c) + Number(c.exhausted) * 2 + Number(f.onDefeat);
    if (frame.kind === 'zone-inspection' && frame.owner !== d.playerId) return valuation(s, c);
    if (frame.kind === 'search' || frame.kind === 'zone-search' || q.disclose)
      return (
        Number(f.removal) * 2 +
        Number(f.draw) +
        Number(!!f.arena) +
        Math.min(f.cost, s.round + 2) -
        Math.max(0, f.cost - s.round - 2)
      );
    return valuation(s, c);
  });
  const blank =
    payment &&
    q.cards.every(id => {
      const c = s.cards[id]!,
        f = describe(c.cardId);
      return (
        c.cardId === 'credit' ||
        (c.zone === 'resources' && !f.smuggle && !f.plot && !c.abilityUses.deploy)
      );
    });
  if (frame.kind === 'exploit-payment') {
    const p = s.playPayment!;
    const pool = spendingPower(s, d.playerId, p.intent.plotPayment ? p.intent.card : undefined);
    let needed = 0;
    while (
      needed < q.max &&
      resourcePayment(s, d.playerId, Math.max(0, p.remaining - 2 * needed)) > pool
    )
      needed++;
    return combinations(q, order, needed);
  }
  const want = payment || frame.kind === 'arrange-deck' ? q.min : q.max;
  return combinations(q, order, want, 8, blank, damageSplit(s, d, frame, q, order));
}

function rankAttack(s: GameState, i: Extract<Intent, { kind: 'attack' }>, seat: string) {
  const u = combat(s, s.cards[i.attacker]!),
    target = s.cards[i.defender]!;
  if (target.zone === 'base') {
    const left = life(s, target.controller);
    return u.attack >= left
      ? 12
      : 2.25 + 0.21 * u.attack + 0.13 * u.restore + (left <= 8 ? 1.1 : 0);
  }
  const v = combat(s, target),
    protectedTarget = activeLasting(s, target).some(e => e.preventCombatDamage),
    hits = (!v.shield || u.saboteur) && (!protectedTarget || damageIsUnpreventable(s, u.c)),
    kills = hits && u.attack >= v.hp;
  const survives = u.shield || u.hp > v.counter || (u.first && kills);
  const excess = u.overwhelm && kills ? u.attack - v.hp : 0;
  if (excess >= life(s, v.c.controller)) return 11;
  if (kills && v.ready && v.attack >= life(s, seat)) return 8;
  return (
    1.75 +
    (kills ? 1.35 + 0.24 * material(v) : hits ? 0.4 : 0) +
    Number(v.ready) * 0.38 +
    excess * 0.4 +
    0.14 * u.restore -
    (survives ? 0 : 0.45 + 0.35 * material(u)) -
    (survives && !u.shield ? v.counter * 0.13 : 0)
  );
}

// Claiming closes the current action phase for that player. Measure
// available face damage once per eligible attacker, including Raid.
export function unspent(s: GameState) {
  const d = s.execution.decision;
  if (!d || d.kind !== 'action') return 0;
  let damage = 0;
  for (const { intent: i } of d.options)
    if (i.kind === 'attack' && s.cards[i.defender]!.zone === 'base')
      damage += combat(s, s.cards[i.attacker]!).attack;
  return damage;
}
function rank(s: GameState, i: Intent, d: Decision, frame: Frame, ctx: Context): number {
  const actor = d.playerId,
    foe = opponent(s, actor),
    player = s.players[actor]!;
  switch (i.kind) {
    case 'initiative':
    case 'choose-player':
    case 'trigger-player':
    case 'delayed-player':
      return i.playerId === actor ? 4 : 0;
    case 'mulligan': {
      const hand = player.hand.map(id => s.cards[id]!.cardId);
      const redraw =
        actor === ctx.seat ? mulligan(ctx.profile, hand) : !hand.some(id => describe(id).cost <= 2);
      return redraw === i.take ? 4 : 0;
    }
    case 'attack':
      return rankAttack(s, i, actor);
    case 'pass':
      return (s.initiative.claimed ? 1.2 : 0.1) - Math.min(3, unspent(s));
    case 'take-initiative':
      return 1.45 + (s.consecutivePasses ? 1.25 : 0) - Math.min(4, unspent(s));
    case 'use-ability': {
      const c = s.cards[i.card]!,
        def = cardDefinition(s, c.cardId);
      if (
        i.abilityId === 'deploy' ||
        (def.kind === 'leader' &&
          def.faces.leader.actions?.some(
            a => a.id === i.abilityId && a.effects.some(e => e.kind === 'deploy'),
          ))
      )
        return 4.65;
      if (def.kind === 'leader' && c.zone === 'base') return 2.45;
      return 2.05;
    }
    case 'play': {
      const c = s.cards[i.card]!,
        f = describe(c.cardId);
      const unit = !!f.arena && !i.piloting;
      if (f.blast >= life(s, foe)) return 8;
      // Explore an attack with a boost before the unboosted swing
      // when the game could end on the first action after regroup.
      if (
        ctx.regroup &&
        actor === ctx.seat &&
        f.kind === 'event' &&
        f.attack &&
        f.buff &&
        life(s, foe) <= 8 &&
        unspent(s)
      )
        return 5;
      if (unit)
        return (
          2.35 +
          0.14 * Math.min(f.cost, 8) +
          Number(f.ambush) * 0.42 +
          Number(f.ready) * 0.65 +
          Number(f.ramp && s.round < 5) * 0.8 +
          Number(f.onPlay) * 0.36 +
          Number(f.keywords.has('Sentinel')) * 0.38
        );
      if (i.target)
        return 1.75 + (s.cards[i.target]?.controller === actor ? 0.9 : -0.2) + 0.12 * f.cost;
      return (
        1.6 +
        Number(f.removal) * 1.1 +
        Number(f.ramp && s.round < 5) * 1.6 +
        Number(f.draw) * 0.6 +
        0.1 * f.cost
      );
    }
    case 'target': {
      const target = s.cards[i.card]!,
        friendly = target.controller === actor;
      const positive =
        frame.kind === 'effect' &&
        /heal|friendly|ready|shield|experience|attack-with|select-attacker/.test(frame.effect.kind);
      if (target.zone === 'base') return friendly === positive ? 5 : -1;
      if (target.zone === 'deck' || target.zone === 'hand')
        return 2 + 0.14 * describe(target.cardId).cost;
      return (
        (friendly === positive ? 2 : 0.1) +
        0.28 * valuation(s, target) +
        Number(!target.exhausted) * 0.35
      );
    }
    case 'keep-unique':
      return valuation(s, s.cards[i.card]!) + Number(!s.cards[i.card]!.exhausted);
    case 'decline-effect':
      return frame.kind === 'exploit-payment' || frame.kind === 'free-play-choice' ? -4 : 0.2;
    case 'choose-mode':
      if (frame.kind === 'combat-order') {
        const attack = s.attacks.find(a => a.id === frame.attackId)!;
        if (i.mode === 'attacker-first') return 3;
        if (i.mode === 'defender-first' && !attack.additionalDefender) {
          const u = combat(s, s.cards[attack.attacker.instanceId]!);
          const v = combat(s, s.cards[attack.defender.instanceId]!);
          if (u.grit && (u.shield || u.hp > v.counter)) return 2.5;
        }
      }
      return i.mode === 'play-for-free' ? 4 : i.mode === 'pay-cost' ? 2.5 : 1.75;
    default:
      return 1.6;
  }
}

// Use an observed top card or the remaining multiset for a self-name.
// In a deeper hypothetical position never rely on sampled draw order.
function nameOptions(s: GameState, ctx: Context, actor: string, self: boolean) {
  const candidates: string[] = [];
  if (self) {
    if (actor === ctx.seat && ctx.knownTop && s.revision === ctx.rootRevision)
      candidates.push(ctx.knownTop);
    const counts = new Map<string, number>();
    for (const id of s.players[actor]!.deck) {
      const cardId = s.cards[id]!.cardId;
      counts.set(cardId, (counts.get(cardId) ?? 0) + 1);
    }
    const frequency = [...counts].sort(([a, x], [b, y]) => y - x || Number(a > b) - Number(a < b));
    candidates.push(...frequency.map(([id]) => id));
  }
  if (actor === ctx.seat) candidates.push(...ctx.names, ...ctx.profile.cards.keys());
  else {
    // When modelling a reply, use known public cards of the named
    // player. An opponent cannot condition its reply on our hidden hand.
    candidates.push(
      ...[...s.ground, ...s.space, ...s.players[ctx.seat]!.discard]
        .map(id => s.cards[id]!)
        .filter(c => c.owner === ctx.seat)
        .map(c => c.cardId),
    );
    candidates.push(...ctx.names);
  }
  const names = new Map<string, string>();
  for (const id of candidates) {
    const title = bundledCatalog.title(id);
    if (title && !names.has(title)) names.set(title, id);
    if (names.size === 12) break;
  }
  return [...names.values()];
}

// Only collapse plain token units. A marked copy, an active combatant,
// a guard or a host may be worth targeting even at identical printed stats.
function tokenTarget(s: GameState, intent: Intent) {
  const id =
    intent.kind === 'attack' ? intent.defender : intent.kind === 'target' ? intent.card : undefined;
  if (!id) return;
  const c = s.cards[id]!;
  const def = cardDefinition(s, c.cardId);
  if (
    def.kind !== 'unit' ||
    !def.token ||
    !isUnit(s, c) ||
    c.copiedCardId ||
    s.attacks.length ||
    s.delayedEffects.length ||
    s.captured.some(x => s.cards[x]!.capturedBy?.instanceId === id) ||
    activeLasting(s, c).length ||
    attachedUpgrades(s, c).length ||
    s.lastingEffects.some(e => e.source.instanceId === id) ||
    s.phaseHistory.attacks.some(x => x.instanceId === id) ||
    s.phaseHistory.damageAttempts.some(x => x.instanceId === id) ||
    s.phaseHistory.healedUnits?.some(x => x.instanceId === id) ||
    s.phaseHistory.damagedUnits.some(x => x.instanceId === id)
  )
    return;
  const { instanceId, visibility, ...attributes } = c;
  return JSON.stringify([
    intent.kind,
    intent.kind === 'attack' ? intent.attacker : null,
    attributes,
  ]);
}

// All moves address the offered order. Only the server adapter resolves a
// position to a physical ID. A composite action is always a single edge.
export function options(s: GameState, ctx: Context, cap = Infinity): Choice[] {
  const d = s.execution.decision!,
    frame = s.execution.frames[0]!;
  return withQueries(s, () => {
    const choices: Choice[] = [];
    const variants = selection(s, d, frame, ctx);
    const naming =
      frame.kind === 'effect' && frame.effect.kind === 'name-card'
        ? nameOptions(
            s,
            ctx,
            d.playerId,
            frame.effect.effects.some(e => e.kind === 'inspect-zone' && e.player === 'self'),
          )
        : undefined;
    const numbering = frame.kind === 'effect' && frame.effect.kind === 'choose-number';
    const duplicates = new Set<string>();
    for (const [option, { intent }] of d.options.entries()) {
      if (intent.kind === 'use-ability') {
        const source = s.cards[intent.card]!;
        const action = effectiveAbilities(s, source).actions?.find(a => a.id === intent.abilityId);
        if (
          action?.effects.length &&
          action.effects.every(e => e.kind === 'deploy' && !deployCondition(s, d.playerId, e))
        )
          continue;
      }
      if (
        intent.kind === 'play' &&
        s.cards[intent.card]!.zone === 'hand' &&
        !s.grantedPlays.length
      ) {
        const { card, ...rest } = intent;
        const key = JSON.stringify([s.cards[card]!.cardId, rest]);
        if (duplicates.has(key)) continue;
        duplicates.add(key);
      }
      const token = tokenTarget(s, intent);
      if (token) {
        if (duplicates.has(token)) continue;
        duplicates.add(token);
      }
      const r = rank(s, intent, d, frame, ctx);
      const decline =
        intent.kind === 'decline-effect' && (d.selection?.allocation || d.selection?.disclose);
      for (const [v, picks] of (decline ? [[]] : variants).entries()) {
        const push = (move: Move, cost = 0) => {
          const c = { intent, rank: r - 0.34 * v - cost, move };
          if (!excluded(s, ctx, c)) choices.push(c);
        };
        if (naming) {
          for (const [j, namedCardId] of naming.entries())
            push({ option, picks, namedCardId }, j * 0.14);
        } else if (numbering) {
          for (let n = 0; n <= 10; n++)
            push({ option, picks, chosenNumber: n }, Math.abs(3 - n) * 0.2);
        } else push({ option, picks });
      }
    }
    if (!choices.length) throw new Error('Empty legal completion set for ' + frame.kind);
    return choices.sort((a, b) => b.rank - a.rank).slice(0, cap);
  });
}
