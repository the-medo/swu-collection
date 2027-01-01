import type { CardDefinition } from '../../cards/definition.ts';

// Column order is part of the checkpoint contract. There is deliberately no
// index for a card, name, set, printing, ability ID or named binding.
export const CARD_SCHEMA = 'crossfire-ast-v1';
export const CARD_WIDTH = 208;
const words = (s: string) => s.split(' ');
const keywords = words(
  'Sentinel Shielded Support Grit Overwhelm Saboteur Ambush Hidden Plot Coordinate Fortify Raid Restore Exploit Smuggle Piloting Bounty',
);
const operations = {
  damage:
    /^(damage(-unit|-target|-defender|-bound|-units)?|units-damage-target|friendly-units-damage-different-enemies|token-and-damage)$/,
  baseDamage: /^damage-(base|bases|chosen-bases|own-base)$/,
  indirect: /^indirect-damage$/,
  divided: /^(divide-damage|damage-assignments|choose-group-damage)$/,
  heal: /^heal($|-)/,
  draw: /^draw-card/,
  discard: /discard|^mill$/,
  defeat: /^defeat($|-)/,
  bounce: /^(return-|unit-to-deck|bottom-)/,
  exhaust: /^exhaust($|-)/,
  ready: /^ready($|-)/,
  capture: /^capture-/,
  rescue: /^rescue-/,
  resource: /^(resource-(top|card|cards|departed)|self-resource)$/,
  search: /^(search-|look-deck|inspect-zone)/,
  play: /^(play-unit|play-card|plot-play|grant-discard-play)$/,
  attack: /^(attack-(with-unit|bound|series)|ambush|support)$/,
  control: /^(take-control|exchange-control)/,
  create: /^create-unit$/,
  credit: /^create-credits$/,
  force: /^gain-force$/,
  modify: /^(modify|phase-stat-modifier)/,
  prevent: /^prevent-/,
  move: /^(move-|attach-|reattach-|detach-)/,
  repeat: /^(repeat-|use-.+-abilit|extra-action)/,
  schedule: /^schedule-/,
};
const stats = words(
  'unit upgrade event leader base player-token token unique ground space cost power hp deploy alternate leaderActions unitActions pilotPower pilotHP entersReady Vigilance Command Aggression Cunning Heroism Villainy',
);
const timings = words(
  'played attack attacked defeated deployed damaged created regroup-start action-start friendly-defeated enemy-defeated friendly-attack enemy-attack combat-damage-dealt drawn attached',
);
const mechanics = words(
  'actions epic roundLimit phaseLimit triggers auras constant grants conditions filters traitFilter aspectFilter friendly enemy optional if choice select random free discount powerBonus hpBonus powerLoss hpLoss shield experience weakness advantage phase round first last combatOrder combatPrevention costs abilityLoss variable',
);
const traits = words(
  'Imperial Rebel Jedi Sith Force Vehicle Pilot Trooper Underworld Droid Mandalorian Republic Separatist Clone Spectre Resistance FirstOrder Official',
);
const pair = (key: string) => [key, key + 'Amount'];
const named = [
  ...stats,
  ...keywords.flatMap(pair),
  ...Object.keys(operations).flatMap(pair),
  ...timings.map(t => 'on:' + t),
  ...mechanics,
  ...traits.map(t => 'trait:' + t),
];
const traitBins = 12;
const opBins = CARD_WIDTH - named.length - traitBins;
const bins = (name: string, n: number) => Array.from({ length: n }, (_, i) => name + i);
export const columns = [...named, ...bins('traitBin', traitBins), ...bins('operationBin', opBins)];
const index = new Map(columns.map((name, i) => [name, i]));
if (index.size !== CARD_WIDTH || opBins < 8) throw new Error('Invalid AST feature layout');

// Stable feature hashing gives new traits and operations a representation
// without refitting a vocabulary. Only mechanical terms reach this function.
export function bucket(term: string, width: number) {
  let n = 2166136261;
  for (let i = 0; i < term.length; i++) n = Math.imul(n ^ term.charCodeAt(i), 16777619);
  return (n >>> 0) % width;
}

type Metadata = { keywords?: readonly string[]; traits?: readonly string[] };
const ops = Object.entries(operations);
export function extractCardFeatures(card: CardDefinition, metadata?: Metadata) {
  const values = new Float32Array(CARD_WIDTH);
  const add = (name: string, amount = 1) => {
    const i = index.get(name);
    if (i !== undefined) values[i] = Math.min(4, values[i]! + amount);
  };
  const max = (name: string, n = 1) => {
    const i = index.get(name);
    if (i !== undefined) values[i] = Math.max(values[i]!, Math.min(4, n));
  };
  const leader = card.kind === 'leader' ? card : undefined;
  const unit = card.kind === 'unit' ? card : leader?.faces.unit;
  const upgrade =
    card.kind === 'upgrade' ? card : card.kind === 'unit' ? card.upgrade : leader?.faces.upgrade;
  add(card.kind);
  if ('token' in card && card.token) add('token');
  if (card.unique) add('unique');
  if (unit) add(unit.arena);
  if (card.kind === 'unit' && card.entersReady) add('entersReady');
  add('cost', ('cost' in card ? card.cost : (leader?.printedCost ?? 0)) / 10);
  add('power', (unit?.power ?? 0) / 10);
  add('hp', (card.kind === 'base' ? card.hp : (unit?.hp ?? 0)) / 10);
  if (leader) {
    add('deploy', (leader.printedCost ?? 0) / 10);
    if (leader.faces.alternate) add('alternate');
    add('leaderActions', leader.faces.leader.actions?.length ?? 0);
    add('unitActions', leader.faces.unit?.actions?.length ?? 0);
  }
  if (upgrade) {
    add('pilotPower', upgrade.modifiers.power / 10);
    add('pilotHP', upgrade.modifiers.hp / 10);
  }
  for (const a of card.aspects) add(a);
  for (const t of new Set([...card.traits, ...(metadata?.traits ?? [])])) {
    max('trait:' + t.replaceAll(' ', ''));
    max('traitBin' + bucket(t, traitBins));
  }
  const keyword = (key: string, n = 1) => {
    max(key);
    max(key + 'Amount', n / 5);
  };
  for (const k of metadata?.keywords ?? []) if (keywords.includes(k)) keyword(k);
  function visit(o: unknown, parent: string) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) {
      for (const row of o) visit(row, parent);
      return;
    }
    const node = o as Record<string, unknown>;
    const kind = typeof node.kind === 'string' ? node.kind : '';
    if (kind && parent !== 'root') {
      add('operationBin' + bucket(kind, opBins), 0.25);
      const magnitude = node.amount ?? node.count ?? node.max;
      if (typeof magnitude === 'object') add('variable');
      for (const [name, re] of ops)
        if (re.test(kind)) {
          add(name);
          add(
            name + 'Amount',
            (typeof magnitude === 'number' ? magnitude : magnitude === 'all' ? 8 : 1) / 5,
          );
        }
      if (
        kind === 'deploy' &&
        node.condition &&
        typeof node.condition === 'object' &&
        'amount' in node.condition &&
        typeof node.condition.amount === 'number'
      )
        max('deploy', node.condition.amount / 10);
      if (kind === 'if') add('if');
      if (kind.startsWith('choose-')) add('choice');
      if (kind.startsWith('select-')) add('select');
      if (kind.includes('random')) add('random');
      if (kind === 'distribute' || kind === 'give-token' || kind === 'give-self-token') {
        const benefit = node.token ?? node.benefit;
        if (typeof benefit === 'string')
          add(benefit, typeof magnitude === 'number' ? magnitude : 1);
      }
    }
    if (typeof node.timing === 'string') add('on:' + node.timing);
    if (
      node.limit === 'once-per-game' ||
      (typeof node.limit === 'object' && node.limit && 'per' in node.limit)
    )
      add('epic');
    if (node.limit === 'once-per-phase') add('phaseLimit');
    if (node.limit === 'once-per-round') add('roundLimit');
    if (node.duration === 'phase' || node.duration === 'round') add(node.duration);
    if (node.filter || node.attachFilter || (parent === 'filter' && node.controller))
      add('filters');
    if (node.condition) add('conditions');
    if (node.trait || node.anyTrait || node.sharesTraitWith) add('traitFilter');
    if (node.aspect || node.anyAspect || (parent === 'filter' && node.aspects)) add('aspectFilter');
    if (node.controller === 'friendly' || node.player === 'self') add('friendly');
    if (node.controller === 'enemy' || node.player === 'enemy') add('enemy');
    if (node.optional) add('optional');
    if (node.free) add('free');
    if (node.discount || node.costReductions || node.playReductions || node.ignoreAspectPenalties)
      add('discount');
    if (node.firstCombatDamage) add('first');
    if (node.combatDamageLast) add('last');
    if (node.defenderCombatFirst) add('combatOrder');
    if (node.preventCombatDamage || node.cannotDealCombatDamage) add('combatPrevention');
    if (node.loseAbilities || node.loseKeywords || node.hostLosesAbilities) add('abilityLoss');
    if (parent !== 'root' && parent !== 'unit' && parent !== 'filter') {
      for (const field of ['power', 'hp']) {
        const n = node[field + 'Bonus'] ?? node[field + 'Modifier'] ?? node[field];
        if (typeof n === 'number' && n) add(field + (n > 0 ? 'Bonus' : 'Loss'), Math.abs(n) / 5);
      }
    }
    for (const key of ['actions', 'triggers', 'auras', 'constant', 'grants', 'costs']) {
      const entries = node[key];
      if (entries) add(key, Array.isArray(entries) ? entries.length : 1);
    }
    if (Array.isArray(node.keywords))
      for (const k of node.keywords) if (keywords.includes(k)) keyword(k);
    if (typeof node.keyword === 'string' && keywords.includes(node.keyword)) keyword(node.keyword);
    for (const key of ['raid', 'restore', 'exploit', 'bounties', 'piloting', 'smuggle']) {
      const value = node[key];
      if (value === undefined) continue;
      const name = key === 'bounties' ? 'Bounty' : key[0]!.toUpperCase() + key.slice(1);
      if (Array.isArray(value)) {
        if (value.length) keyword(name, value[0]?.cost ?? value.length);
      } else keyword(name, typeof value === 'number' ? value : 1);
    }
    for (const [key, child] of Object.entries(node)) visit(child, key);
  }
  visit(card, 'root');
  return values;
}

const cache = new WeakMap<CardDefinition, Float32Array>();
export function staticFeatures(card: CardDefinition) {
  let row = cache.get(card);
  if (!row) {
    row = extractCardFeatures(card);
    cache.set(card, row);
  }
  return row;
}

// Compile the immutable release once when starting a model or data actor.
export function precompute(cards: readonly CardDefinition[]) {
  for (const card of cards) staticFeatures(card);
}
