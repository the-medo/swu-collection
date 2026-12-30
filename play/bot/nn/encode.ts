import { cardDefinition, catalogFor } from '../../cards/catalog.ts';
import { effectiveAbilities, potentialAbilitySources } from '../../engine/effective-abilities.ts';
import { activeLasting } from '../../engine/lasting.ts';
import { instanceDefinition } from '../../engine/instance-definition.ts';
import { isUnit, attachedUpgrades } from '../../engine/attachments.ts';
import { withQueries } from '../../engine/queries.ts';
import { opponent, playCost } from '../../engine/state.ts';
import type { CardInstance, GameState, Decision, Zone, DelayedEffect } from '../../engine/model.ts';
import type { Move } from '../eval/policy.ts';
import { combat, life } from '../evaluate.ts';
import { actionTensors, inspectedCards } from './actions.ts';
import { CARD_SCHEMA, CARD_WIDTH, staticFeatures } from './card-features.ts';
import { TEXT_WIDTH, type FrozenText } from './text.ts';
import layout from './layout.json';

if (layout.cardSchema !== CARD_SCHEMA || layout.ast !== CARD_WIDTH || layout.text !== TEXT_WIDTH)
  throw new Error('Incompatible tensor layout');
export type BeliefSummary = ReadonlyMap<string, number>;
export type Position = {
  n: number;
  a: number;
  width: number;
  entities: Float32Array;
  relations: Uint8Array;
  actions: Float32Array;
  links: Int32Array;
  picks: Float32Array;
};
export enum Relation {
  AttachedTo = 1,
  SameArena = 2,
  CapturedBy = 4,
  SameController = 8,
  HostOf = 16,
  CaptorOf = 32,
  DelayedTarget = 64,
  DelayedSource = 128,
}
export enum Live {
  Present,
  Global,
  DeckMean,
  DeckMax,
  Belief,
  Base,
  Ground,
  Space,
  Hand,
  Resources,
  Discard,
  Captured,
  Deck,
  Named,
  Controller,
  Owner,
  Known,
  Inspected,
  Top,
  Exhausted,
  Deployed,
  Back,
  Damage,
  Power,
  Health,
  Attack,
  Cost,
  EpicAvailable,
  EpicUsed,
  DeployUsed,
  Shields,
  Experience,
  Bounties,
  Captive,
  Upgrade,
  Modified,
  TemporaryPower,
  TemporaryHP,
  OutgoingBlocked,
  IncomingBlocked,
  Sentinel,
  Overwhelm,
  Saboteur,
  Grit,
  Raid,
  Restore,
  CannotAttackBase,
  Ready,
  ScheduledDefeat,
  ScheduledBottom,
  ScheduledReturn,
  ScheduledRescue,
  ScheduledControl,
  ControlOnDeparture,
  ActionEffect,
  RegroupEffect,
  Copy,
  Ambush,
  FirstDamage,
  Counter,
  NextAttack,
  Engine,
  PendingSource,
  PendingTarget,
}
const zones: Record<Zone, number> = {
  base: Live.Base,
  ground: Live.Ground,
  space: Live.Space,
  hand: Live.Hand,
  resources: Live.Resources,
  discard: Live.Discard,
  purged: Live.Named,
  captured: Live.Captured,
  deck: Live.Deck,
  'set-aside': Live.Named,
};
const decisions: Decision['kind'][] = [
  'action',
  'resource',
  'mulligan',
  'initiative',
  'trigger-player',
  'trigger',
  'effect',
  'unique',
  'replacement',
  'search',
  'delayed-player',
  'delayed',
];

// Cache only by immutable posterior snapshot. The posterior replaces the
// map on new evidence. No board, deck order or copy ID lives in this cache.
const beliefs = new WeakMap<
  BeliefSummary,
  { catalog: object; text?: FrozenText; vector: Float32Array }
>();
// A stratified summary also gives cards in the tail a share without
// doing a dense AST projection of a thousand titles after every reveal.
// Use deterministic interval midpoints, never the game's chance stream.
function summarize(belief: BeliefSummary) {
  let total = 0;
  for (const p of belief.values()) {
    if (!Number.isFinite(p) || p < 0) throw new Error('Invalid belief');
    total += p;
  }
  if (belief.size <= 64 || !total) return belief;
  const sampled = new Map<string, number>();
  let cumulative = 0,
    previous = 0;
  for (const [id, p] of belief) {
    cumulative += p;
    const end = Math.round((cumulative * 64) / total);
    if (end > previous) sampled.set(id, end - previous);
    previous = end;
  }
  return sampled;
}

function accumulate(x: Float32Array, k: number, row: Float32Array, weight: number) {
  for (let j = 0; j < row.length; j++) x[k + j] = x[k + j]! + weight * row[j]!;
}

function beliefVector(s: GameState, belief: BeliefSummary, text?: FrozenText) {
  const cached = beliefs.get(belief),
    catalog = catalogFor(s);
  if (cached && cached.catalog === catalog && cached.text === text) return cached.vector;
  const vector = new Float32Array(CARD_WIDTH + (text ? TEXT_WIDTH : 0));
  let mass = 0;
  for (const [id, p] of summarize(belief)) {
    if (!p) continue;
    const row = staticFeatures(catalog.definition(id));
    accumulate(vector, 0, row, p);
    if (text) {
      const ext = text.rows.get(id)!;
      accumulate(vector, CARD_WIDTH, ext, p);
    }
    mass += p;
  }
  if (mass) for (let i = 0; i < vector.length; i++) vector[i] = vector[i]! / mass;
  beliefs.set(belief, { catalog, text, vector });
  return vector;
}

function pool(
  x: Float32Array,
  mean: number,
  max: number,
  row: Float32Array,
  copies: number,
  count: number,
) {
  accumulate(x, mean, row, copies);
  if (!count) x.set(row, max);
  else for (let j = 0; j < row.length; j++) x[max + j] = Math.max(x[max + j]!, row[j]!);
}
// Sibling leaves often differ only in combat. Cache a single immutable
// aggregate per list. Verify the entire remaining multiset before reuse.
const decks = new WeakMap<
  readonly string[],
  {
    catalog: object;
    text?: FrozenText;
    counts: Map<string, number>;
    rows: Float32Array;
  }
>();
function poolDeck(
  s: GameState,
  x: Float32Array,
  width: number,
  ownDeck: readonly string[],
  remaining: Map<string, number>,
  text?: FrozenText,
) {
  const cached = decks.get(ownDeck),
    catalog = catalogFor(s);
  if (
    cached &&
    cached.catalog === catalog &&
    cached.text === text &&
    cached.counts.size === remaining.size
  ) {
    let same = true;
    for (const [id, n] of remaining)
      if (cached.counts.get(id) !== n) {
        same = false;
        break;
      }
    if (same) {
      x.set(cached.rows, width);
      return;
    }
  }
  // Never iterate actual deck slots. Sum in canonical multiset order even
  // when an actor constructs its list from a shuffled hypothetical world.
  const mean = width + layout.live,
    max = 2 * width + layout.live;
  let count = 0;
  for (const id of [...remaining.keys()].sort()) {
    const copies = remaining.get(id)!;
    if (copies <= 0) continue;
    const def = cardDefinition(s, id),
      row = staticFeatures(def);
    const curve = width + 5 + Math.min(12, 'cost' in def ? def.cost : 0);
    x[curve] = x[curve]! + copies;
    pool(x, mean, max, row, copies, count);
    if (text) pool(x, mean + CARD_WIDTH, max + CARD_WIDTH, text.rows.get(id)!, copies, count);
    count += copies;
  }
  if (count) for (let j = 5; j < width; j++) x[width + j] = x[width + j]! / count;

  decks.set(ownDeck, { catalog, text, counts: remaining, rows: x.slice(width, width * 3) });
}

function publicLinks(cards: CardInstance[], ids: Map<string, number>, n: number) {
  const edges = new Uint8Array(n * n);
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]!,
      a = i + layout.contexts;
    const arena = c.zone === 'ground' || c.zone === 'space';
    for (let j = 0; j < i; j++) {
      const other = cards[j]!,
        b = j + layout.contexts;
      const common =
        (c.controller === other.controller ? Relation.SameController : 0) |
        (arena && c.zone === other.zone ? Relation.SameArena : 0);
      edges[a * n + b] = edges[b * n + a] = common;
    }
  }
  for (const [i, c] of cards.entries()) {
    const a = i + layout.contexts,
      ref = c.attachedTo ?? c.capturedBy;
    if (!ref) continue;
    const b = ids.get(ref.instanceId);
    if (!b || cards[b - layout.contexts]!.incarnation !== ref.incarnation) continue;
    edges[a * n + b] =
      edges[a * n + b]! | (c.attachedTo ? Relation.AttachedTo : Relation.CapturedBy);
    edges[b * n + a] = edges[b * n + a]! | (c.attachedTo ? Relation.HostOf : Relation.CaptorOf);
  }
  return edges;
}

// Scheduled payments and victory are public announcements. An effect on a
// card is only linked when the projection could still name this exact copy.
function scheduled(
  s: GameState,
  seat: string,
  ids: Map<string, number>,
  x: Float32Array,
  width: number,
  relations: Uint8Array,
  n: number,
) {
  function current(ref: DelayedEffect['source'] | DelayedEffect['target']) {
    if (!ref) return;
    const i = ids.get(ref.instanceId);
    if (!i || !x[i * width + Live.Known]) return;
    const c = s.cards[ref.instanceId]!;
    if (c.incarnation === ref.incarnation && c.visibility === ref.visibility) return i;
  }
  function add(e: DelayedEffect) {
    const base = 48 + (e.playerId === seat ? 0 : 4);
    if (e.kind === 'resources-at-regroup' || e.kind === 'resources-at-action') {
      const at = base + Number(e.kind === 'resources-at-action');
      x[at] = x[at]! + e.amount / 10;
    } else if (e.kind === 'victory-at-regroup') x[base + 2 + Number(e.arena === 'space')] = 1;
    else {
      if (e.kind === 'effects-at-action' || e.kind === 'effects-at-regroup') {
        const col = 56 + (e.playerId === seat ? 0 : 2) + Number(e.kind === 'effects-at-regroup');
        x[col] = x[col]! + 1;
      }
      const src = current(e.source),
        dst = current(e.target);
      if (src && (!e.target || dst)) x[src * width + Live.PendingSource] = 1;
      if (dst) x[dst * width + Live.PendingTarget] = 1;
      if (src && dst) {
        relations[src * n + dst] = relations[src * n + dst]! | Relation.DelayedTarget;
        relations[dst * n + src] = relations[dst * n + src]! | Relation.DelayedSource;
      }
      const index = e.target ? dst : src;
      if (!index) return;
      const at = index * width;
      switch (e.kind) {
        case 'defeat-at-regroup':
          x[at + Live.ScheduledDefeat] = 1;
          break;
        case 'regroup-operation':
          x[at + (e.operation === 'bottom' ? Live.ScheduledBottom : Live.ScheduledDefeat)] = 1;
          break;
        case 'return-at-regroup':
          x[at + Live.ScheduledReturn] = 1;
          break;
        case 'rescue-at-regroup':
          x[at + Live.ScheduledRescue] = 1;
          break;
        case 'control-at-regroup':
          x[at + Live.ScheduledControl] = 1;
          break;
        case 'control-on-departure':
          x[at + Live.ControlOnDeparture] = 1;
          break;
        case 'effects-at-action':
          x[at + Live.ActionEffect] = 1;
          break;
        case 'effects-at-regroup':
          x[at + Live.RegroupEffect] = 1;
          break;
      }
    }
  }
  for (const e of s.delayedEffects) add(e);
  for (const frame of s.execution.frames)
    if (frame.kind === 'delayed-batch') for (const e of frame.effects) add(e);
}

function live(s: GameState, c: CardInstance, x: Float32Array, k: number, seat: string) {
  const def = instanceDefinition(s, c);
  x[k + Live.Known] = 1;
  x[k + Live.Copy] = Number(!!c.copiedCardId);
  x[k + Live.Back] = Number(c.leaderSide === 'back');
  x[k + Live.DeployUsed] = Number(!!c.abilityUses.deploy);
  x[k + Live.Deployed] = Number(!!c.deployedAs);
  x[k + Live.Captive] = Number(!!c.capturedBy);
  x[k + Live.Upgrade] = Number(!!c.attachedTo);
  if (def.kind === 'base' || def.kind === 'leader') {
    const actions =
      def.kind === 'base'
        ? (def.actions ?? [])
        : Object.values(def.faces).flatMap(f => f.actions ?? []);
    for (const action of actions) {
      const max =
        action.limit === 'once-per-game'
          ? 1
          : typeof action.limit === 'object' && action.limit
            ? action.limit.max
            : 0;
      if (max)
        x[k + ((c.abilityUses[action.id] ?? 0) < max ? Live.EpicAvailable : Live.EpicUsed)] = 1;
    }
    if (def.kind === 'base') x[k + Live.Health] = (def.hp - c.damage) / 10;
  }
  if (c.controller === seat && c.zone === 'hand') x[k + Live.Cost] = playCost(s, c) / 10;
  else if ('cost' in def) x[k + Live.Cost] = def.cost / 10;
  if ((c.zone !== 'ground' && c.zone !== 'space') || !isUnit(s, c)) return;
  const u = combat(s, c);
  x[k + Live.Ambush] = Number(u.ambush);
  x[k + Live.FirstDamage] = Number(u.first);
  x[k + Live.Counter] = u.counter / 10;
  x[k + Live.NextAttack] = u.nextAttack / 10;
  x[k + Live.Engine] = Number(u.engine);
  x[k + Live.Power] = u.power / 10;
  x[k + Live.Health] = u.hp / 10;
  x[k + Live.Attack] = u.attack / 10;
  x[k + Live.Shields] = u.shield / 3;
  x[k + Live.Experience] = attachedUpgrades(s, c).filter(a => a.cardId === 'experience').length / 3;
  x[k + Live.Bounties] = u.bounties / 3;
  x[k + Live.Sentinel] = Number(u.sentinel);
  x[k + Live.Overwhelm] = Number(u.overwhelm);
  x[k + Live.Saboteur] = Number(u.saboteur);
  x[k + Live.Grit] = Number(u.grit);
  x[k + Live.Raid] = u.raid / 5;
  x[k + Live.Restore] = u.restore / 5;
  x[k + Live.CannotAttackBase] = Number(!u.base);
  x[k + Live.Ready] = Number(u.ready);
  for (const mod of activeLasting(s, c)) {
    x[k + Live.Modified] = 1;
    x[k + Live.TemporaryPower] = x[k + Live.TemporaryPower]! + mod.power / 10;
    x[k + Live.TemporaryHP] = x[k + Live.TemporaryHP]! + mod.hp / 10;
    if (mod.preventCombatDamage === true || mod.cannotDealCombatDamage)
      x[k + Live.OutgoingBlocked] = 1;
    if (mod.preventCombatDamage || mod.preventAllDamage) x[k + Live.IncomingBlocked] = 1;
  }
}

// The first four rows are global context, remaining-deck mean and max,
// and opponent beliefs. Legal moves are stable positions in the chooser's
// offer, never physical IDs. Call only for the player who owns that offer.
export function encode(
  s: GameState,
  seat: string,
  legal: readonly Move[],
  ownDeck: readonly string[],
  belief?: BeliefSummary,
  text?: FrozenText,
): Position {
  return withQueries(s, () => {
    const d = s.execution.decision;
    if (!d || d.playerId !== seat || !legal.length) throw new Error('Missing seat decision');
    const foe = opponent(s, seat),
      own = s.players[seat]!;
    const seen = new Set(inspectedCards(s));
    const top =
      own.deck.length &&
      potentialAbilitySources(s, 'lookAtDeckTop').some(
        c => c.controller === seat && effectiveAbilities(s, c).lookAtDeckTop,
      )
        ? own.deck[0]
        : undefined;
    if (top) seen.add(top);
    const ids = new Map<string, number>(),
      cards: CardInstance[] = [];
    const append = (id: string) => {
      if (ids.has(id)) return;
      ids.set(id, layout.contexts + cards.length);
      cards.push(s.cards[id]!);
    };
    for (const player of [seat, foe]) {
      const p = s.players[player]!;
      append(p.base);
      if (!s.cards[p.leader]!.deployedAs) append(p.leader);
      p.tokens.forEach(append);
      if (player === seat || (s.disclosure.revealedHands?.[player] ?? s.disclosure.handsToPlayers))
        p.hand.forEach(append);
      p.resources.forEach(append);
      p.discard.forEach(append);
    }
    s.ground.forEach(append);
    s.space.forEach(append);
    s.captured.forEach(append);
    seen.forEach(append);
    const names = new Map<string, number>();
    for (const move of legal)
      if (move.namedCardId && !names.has(move.namedCardId))
        names.set(move.namedCardId, layout.contexts + cards.length + names.size);
    const n = layout.contexts + cards.length + names.size,
      width = layout.live + CARD_WIDTH + (text ? TEXT_WIDTH : 0);
    const x = new Float32Array(n * width);
    for (let i = 0; i < n; i++) x[i * width] = 1;
    for (let i = 0; i < layout.contexts; i++) x[i * width + i + 1] = 1;
    x.set(
      [
        s.round / 10,
        Number(s.phase === 'setup'),
        Number(s.phase === 'regroup'),
        Number(s.phase === 'action'),
        Number(s.initiative.holder === seat),
        Number(s.initiative.claimed),
        s.consecutivePasses,
        Number(s.activePlayer === seat),
      ],
      5,
    );
    x[13 + decisions.indexOf(d.kind)] = 1;
    for (const [i, player] of [seat, foe].entries()) {
      const p = s.players[player]!;
      x.set(
        [
          life(s, player) / 30,
          p.deck.length / 60,
          p.hand.length / 8,
          p.resources.length / 10,
          p.resources.filter(id => !s.cards[id]!.exhausted).length / 10,
          p.discard.length / 20,
          p.tokens.length / 5,
          Number(s.cards[p.leader]!.exhausted),
          Number(!!s.cards[p.leader]!.deployedAs),
        ],
        25 + i * 9,
      );
    }
    x.set(
      [
        (d.selection?.min ?? 0) / 10,
        (d.selection?.max ?? 0) / 10,
        Number(!!d.selection?.budget),
        Number(!!d.selection?.disclose),
        Number(!!d.selection?.allocation),
      ],
      43,
    );
    const remaining = new Map<string, number>();
    for (const id of ownDeck) remaining.set(id, (remaining.get(id) ?? 0) + 1);
    for (const id of own.purged ?? []) {
      if (ids.has(id)) continue;
      const c = s.cards[id]!;
      if (c.owner === seat && remaining.has(c.cardId))
        remaining.set(c.cardId, remaining.get(c.cardId)! - 1);
    }
    const statics = (id: string, k: number) => {
      x.set(staticFeatures(cardDefinition(s, id)), k + layout.live);
      if (text) x.set(text.rows.get(id)!, k + layout.live + CARD_WIDTH);
    };
    for (const [i, c] of cards.entries()) {
      const k = (i + layout.contexts) * width;
      x[k + zones[c.zone]] = 1;
      x[k + Live.Owner] = Number(c.owner === seat);
      x[k + Live.Controller] = Number(c.controller === seat);
      x[k + Live.Exhausted] = Number(c.exhausted);
      x[k + Live.Damage] = c.damage / 10;
      const inspected = seen.has(c.instanceId);
      x[k + Live.Inspected] = Number(inspected);
      x[k + Live.Top] = Number(c.instanceId === top);
      if (
        c.zone === 'resources' &&
        c.controller !== seat &&
        !inspected &&
        !s.players[foe]!.tokens.includes(c.instanceId)
      )
        continue;
      statics(c.copiedCardId ?? c.cardId, k);
      live(s, c, x, k, seat);
      if (c.owner === seat && c.zone !== 'deck' && remaining.has(c.cardId))
        remaining.set(c.cardId, remaining.get(c.cardId)! - 1);
    }
    const relations = publicLinks(cards, ids, n);
    scheduled(s, seat, ids, x, width, relations, n);
    for (const [name, index] of names) {
      x[index * width + Live.Named] = 1;
      statics(name, index * width);
    }
    poolDeck(s, x, width, ownDeck, remaining, text);
    if (belief) x.set(beliefVector(s, belief, text), 3 * width + layout.live);
    return {
      n,
      a: legal.length,
      width,
      entities: x,
      relations,
      ...actionTensors(s, legal, ids, names, n, i => x[i * width + Live.Cost]!),
    };
  });
}
