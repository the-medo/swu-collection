import type { GameView, VisibleDecision } from '../../view/types.ts';
import { bundledCatalog } from '../../cards/catalog.ts';
import type { Move, Setup } from '../eval/policy.ts';
import type { Deck } from '../eval/decks.ts';
import { evidence, possibleTop } from './evidence.ts';
import { Posterior } from './posterior.ts';
import type { Prior } from './prior.ts';

// A search puts the inspected remainder on the bottom in random order.
// Slots sharing a block must be drawn without replacement within it.
export type Memory = {
  top: string[];
  bottom: (string | readonly string[] | undefined)[];
  hand: string[];
  resources: Map<string, string>;
  deckCount?: number;
};
const empty = (): Memory => ({ top: [], bottom: [], hand: [], resources: new Map() });
function forget(cards: string[], id: string) {
  const i = cards.indexOf(id);
  if (i >= 0) cards.splice(i, 1);
}
export class Knowledge {
  readonly seat: string;
  readonly own: Deck;
  private readonly prior: Prior;
  private readonly openList?: Deck;
  private posterior?: Posterior;
  private readonly memory = new Map<string, Memory>();
  private cursor = 0;
  private searchToTop?: string;
  private mayRevealResource = false;
  private opponentDrew = false;
  // A public trigger-player choice can prove an otherwise unannounced
  // draw. Keep the clue across our own resolution until the rival acts.
  pendingDrawOrder = false;
  private origin?: { source: string; mode?: string; offset: number };
  private publicCards: GameView['cards'] = [];
  private hands = new Map<string, number>();
  private arrangement?: {
    owner: string;
    top: string[];
    bottom: string[];
    faces: Map<string, string>;
  };
  private arrangingOwner?: string;
  private searching?: { owner: string; keepOnTop: boolean };
  constructor(
    { seat, own, openList }: Setup,
    prior: Prior,
    private readonly uniform = false,
  ) {
    this.seat = seat;
    this.own = own;
    this.prior = prior;
    this.openList = openList;
  }
  get open() {
    return this.openList;
  }
  get beliefs() {
    if (!this.posterior) throw new Error('Observation required before sampling');
    return this.posterior;
  }
  for(id: string) {
    if (!this.memory.has(id)) this.memory.set(id, empty());
    return this.memory.get(id)!;
  }
  observe(view: GameView) {
    const opponent = view.players.find(p => p.id !== this.seat)!.id;
    if (!view.decision || view.decision.kind === 'action') this.pendingDrawOrder = false;
    const foreign = view.cards.filter(c => c.owner === opponent && c.face);
    if (!this.posterior) {
      const leader = foreign.find(c => c.face!.printedKind === 'leader')?.face?.cardId;
      const base = foreign.find(c => c.face!.printedKind === 'base')?.face?.cardId;
      if (!leader || !base) throw new Error('Missing public deck identity');
      this.posterior = new Posterior(this.prior, leader, base, this.openList, this.uniform);
    }
    const seen = new Map<string, number>();
    for (const c of foreign)
      if (!c.face!.token && !['leader', 'base'].includes(c.face!.printedKind)) {
        const id = c.face!.cardId;
        seen.set(id, (seen.get(id) ?? 0) + 1);
      }
    for (const [id, n] of seen) this.beliefs.see(id, n);
    const delta = view.events.slice(this.cursor);
    this.cursor = view.events.length;
    const previous = new Map(view.players.map(p => [p.id, this.for(p.id).deckCount]));
    const owners = new Map(view.cards.map(c => [c.id, c.owner]));
    // An effect's actor can return or discard somebody else's card.
    // Prefer a live public reference, then an unambiguous departure and
    // finally a unique hand-count increase. Never guess a bounce by actor.
    const departed = this.publicCards.filter(c => c.face && !owners.has(c.id));
    const gained = view.players.filter(p => p.handCount > (this.hands.get(p.id) ?? p.handCount));
    const ownerOf = (c: GameView['events'][number]['cards'][number]) => {
      if (c.currentCardId && owners.has(c.currentCardId)) return owners.get(c.currentCardId);
      const possible = new Set(departed.filter(d => d.face!.cardId === c.cardId).map(d => d.owner));
      if (possible.size === 1) return [...possible][0];
    };
    this.hands = new Map(view.players.map(p => [p.id, p.handCount]));
    const before = this.publicCards;
    this.publicCards = view.cards;
    const effect = view.decision?.effect;
    if (effect !== 'order-top-of-deck' && effect !== 'order-bottom-of-deck')
      this.arrangement = undefined;
    // Event order matters. Adding a card to the bottom and drawing the
    // top card can leave the deck count unchanged.
    const expected = new Map(
      view.players.map(p => [p.id, this.for(p.id).deckCount ?? p.deckCount]),
    );
    for (const p of view.players) {
      const info = this.for(p.id);
      for (const id of info.resources.keys())
        if (!view.cards.some(c => c.id === id && c.zone === 'resources')) info.resources.delete(id);
    }
    for (const e of delta) {
      // Search results are revealed immediately. A draw, a trigger or
      // any other intervening event closes this particular search.
      const searchedTop = this.searchToTop;
      this.searchToTop = undefined;
      if (
        [
          'round',
          'played',
          'attacked',
          'ability-used',
          'searched',
          'mulligan',
          'passed',
          'initiative',
          'play-cancelled',
        ].includes(e.type)
      ) {
        this.mayRevealResource = false;
        this.opponentDrew = false;
      }
      if (!e.actor) continue;
      const m = this.for(e.actor);
      const cards = e.cards.map(c => c.cardId);
      // A search result may be a public top card. Two or more cards
      // can be privately reordered, so their exact positions are unknown.
      if (searchedTop && e.actor === opponent && e.type === 'revealed' && e.amount === null) {
        this.observeCopies(cards);
        // Once we have claimed, the rival can start another action
        // without an intervening pass. A zero-result search followed
        // by a play declaration and a real hit can then look identical.
        // Count the public copy but never pin that ambiguous slot.
        const consecutive = view.initiative.claimed && view.initiative.holder === this.seat;
        m.top =
          !consecutive &&
          cards.length === 1 &&
          !e.cards[0]!.currentCardId &&
          possibleTop(searchedTop, cards[0]!)
            ? cards
            : [];
        continue;
      }
      if (
        e.type === 'searched' &&
        e.actor === opponent &&
        cards[0] &&
        evidence(cards[0]).searchToTop
      )
        this.searchToTop = cards[0];
      // Another on-attack trigger (including a granted one) can draw
      // before a resource inspection. A later ambiguous reveal need not
      // be from that draw.
      if (
        e.actor === opponent &&
        cards[0] &&
        ['triggered', 'attacked', 'ability-used', 'played'].includes(e.type) &&
        evidence(cards[0]).revealsResource
      )
        this.mayRevealResource = true;
      // A draw itself is private. A competing trigger may announce a
      // drawn ability, or its owner may reveal the card while resolving it.
      if (
        e.actor === opponent &&
        (e.type === 'triggered' ||
          (this.opponentDrew &&
            !this.mayRevealResource &&
            e.type === 'revealed' &&
            e.amount === null)) &&
        cards.length === 1 &&
        !e.cards[0]!.currentCardId &&
        evidence(cards[0]!).drawnTrigger
      ) {
        this.beliefs.see(cards[0]!);
        if (!m.hand.includes(cards[0]!)) m.hand.push(cards[0]!);
      }
      if (['triggered', 'mode-chosen', 'played', 'ability-used', 'attacked'].includes(e.type)) {
        if (e.actor === opponent && cards[0]) {
          const hint = evidence(cards[0], e.mode);
          // A private rearrangement has no public completion fact.
          // Triggers granted by upgrades name their host. The public
          // choice of mode determines whose deck can have changed.
          const looks = [...hint.looks];
          const host = e.cards[0]!.currentCardId;
          if (host && e.type === 'mode-chosen') {
            for (const attachment of [...before, ...view.cards]) {
              if (attachment.face && attachment.attachedTo === host)
                looks.push(...evidence(attachment.face.cardId, e.mode).looks);
            }
          }
          for (const look of looks) {
            const info = this.for(look.enemy ? this.seat : opponent);
            if (!look.leavesOne) info.top = [];
            if (look.bottom) info.bottom = [];
          }
        }
        // A triggered observer is announced before the played card
        // finishes resolving. It need not be the source of a reveal.
        if (e.type === 'triggered' && cards[0] && !evidence(cards[0]).reveal) continue;
        const continuing = e.type === 'mode-chosen' && cards[0] && evidence(cards[0]).append;
        const offset = continuing
          ? this.origin?.source === cards[0]
            ? this.origin!.offset
            : -1
          : 0;
        this.origin = cards[0] ? { source: cards[0], mode: e.mode, offset } : undefined;
      }
      if (e.type === 'shuffled' || e.type === 'mulligan') {
        m.top = [];
        m.bottom = [];
        if (e.type === 'mulligan') m.hand = [];
        this.arrangement = undefined;
      }
      if (e.type === 'searched' && (!cards[0] || !evidence(cards[0]).zones)) {
        m.top = [];
        // Only the inspecting seat knows how many cards it put back.
        if (e.actor !== this.seat) m.bottom = [];
      }
      if (e.type === 'drawn' && !cards.length) {
        // A draw has one public count and can also have a private list.
        const n = e.amount ?? 0;
        const drawn = m.top.splice(0, n);
        expected.set(e.actor, expected.get(e.actor)! - n);
        if (e.actor === opponent) {
          this.opponentDrew = n > 0;
          m.hand.push(...drawn);
        }
      }
      if (e.type === 'revealed' && e.amount !== null) {
        const hint = this.origin && evidence(this.origin.source, this.origin.mode);
        // reveal-top and reveal-hand emit the owner. For an explicit
        // group reveal the actor is the one resolving the instruction.
        if (!hint?.reveal) continue;
        const owner =
          hint.reveal === 'enemy' ? (e.actor === this.seat ? opponent : this.seat) : e.actor;
        const info = this.for(owner);
        if (hint.reveal === 'hand') info.hand = cards;
        else {
          const at = hint.append ? this.origin!.offset : 0;
          // A rival's private ordering has no public completion fact.
          // Keep the observed multiset as evidence but forget positions.
          if ((hint.ordersTop && owner !== this.seat) || at < 0) info.top = [];
          else if (at <= info.top.length) info.top.splice(at, cards.length, ...cards);
          if (hint.append && at >= 0) this.origin!.offset += cards.length;
        }
        if (owner === opponent) this.observeCopies(cards);
        continue;
      }
      if (e.type === 'put-on-deck') {
        const n = e.amount ?? 1;
        if (!cards.length) {
          // A random bottom operation can move the publicly revealed
          // top group. Preserve only its unordered multiset.
          const hint = this.origin && evidence(this.origin.source, this.origin.mode);
          const known = hint?.reveal && !hint.fromDiscard ? m.top.splice(0, n) : [];
          if (!hint?.fromDiscard && known.length !== n) m.top = [];
          m.bottom.push(
            ...Array<readonly string[] | undefined>(n).fill(known.length === n ? known : undefined),
          );
          continue;
        }
        const detail =
          cards.length === 1 &&
          delta.some(f => f.type === e.type && f.order === e.order && f.cards.length === 2);
        if (detail) continue;
        const destination = evidence(cards[0]!).destination;
        const grown = view.players.filter(p => p.deckCount > (previous.get(p.id) ?? p.deckCount));
        const owner =
          (e.cards[1] && ownerOf(e.cards[1])) ?? (grown.length === 1 ? grown[0]!.id : e.actor);
        const to = this.for(owner);
        expected.set(owner, expected.get(owner)! + n);
        if (cards.length === 2) {
          if (destination === 'deck-top') to.top.unshift(cards[1]!);
          else if (destination === 'deck-bottom') to.bottom.push(cards[1]!);
          else {
            to.top = [];
            to.bottom = [];
          }
          forget(to.hand, cards[1]!);
        } else if (owner !== this.seat) {
          if (destination === 'deck-top') to.top = [];
          else if (destination === 'deck-bottom')
            to.bottom.push(...Array<undefined>(n).fill(undefined));
          else {
            to.top = [];
            to.bottom = [];
          }
          to.hand = [];
        }
      }
      if (['played', 'revealed', 'shown', 'discarded', 'returned-to-hand'].includes(e.type)) {
        const bounce = e.type === 'returned-to-hand';
        const affected =
          bounce || (e.type === 'discarded' && e.cards.length > 1) ? e.cards.slice(1) : e.cards;
        for (const c of affected) {
          const owner =
            ownerOf(c) ?? (bounce ? (gained.length === 1 ? gained[0]!.id : undefined) : e.actor);
          // A leader can inspect a deck on one side and a hand on
          // the other. Resolve its public face and the old hand handle
          // before accounting for any replacement draw.
          const source = e.type === 'discarded' && cards.length > 1 ? e.cards[0] : undefined;
          const previousFace =
            source?.currentCardId &&
            (before.find(p => p.id === source.currentCardId) ??
              view.cards.find(p => p.id === source.currentCardId));
          const side =
            previousFace && previousFace.face?.printedKind === 'leader'
              ? previousFace.zone === 'base'
                ? 'leader'
                : 'unit'
              : undefined;
          const orderedDiscard =
            source &&
            evidence(source.cardId, undefined, side).ordersTop &&
            !before.some(p => p.id === c.currentCardId && p.zone === 'hand');
          if (orderedDiscard && owner && e.actor === opponent) {
            // An opponent who must discard exactly one of two cards
            // leaves the other on top. Do not consume the first card
            // again when reconciling the observed deck size below.
            const info = this.for(owner);
            if (info.top.length < 2) info.top = [];
            else if (info.top.slice(0, 2).includes(c.cardId)) forget(info.top, c.cardId);
            else info.top = [];
            expected.set(owner, expected.get(owner)! - 1);
          }
          if (owner !== opponent) continue;
          const id = c.cardId,
            d = bundledCatalog.find(id),
            enemy = this.for(opponent);
          if (d && ['unit', 'upgrade', 'event'].includes(d.kind) && !('token' in d && d.token))
            this.beliefs.see(id);
          if (bounce) enemy.hand.push(id);
          if (!orderedDiscard && (e.type === 'played' || e.type === 'discarded'))
            forget(enemy.hand, id);
        }
      }
      if (e.actor === opponent && e.type === 'resourced') m.hand = [];
    }
    for (const p of view.players) {
      const info = this.for(p.id);
      // Catch mills and top-deck resources that have no separate draw fact.
      const remaining = expected.get(p.id)! - p.deckCount;
      if (remaining > 0) info.top.splice(0, remaining);
      info.deckCount = p.deckCount;
      if (info.hand.length > p.handCount) info.hand = [];
      if (p.handRevealed)
        info.hand = view.cards
          .filter(c => c.zone === 'hand' && c.owner === p.id && c.face)
          .map(c => c.face!.cardId);
      if (info.bottom.length > p.deckCount)
        info.bottom = p.deckCount ? info.bottom.slice(-p.deckCount) : [];
      info.top.length = Math.min(info.top.length, Math.max(0, p.deckCount - info.bottom.length));
    }
    if (view.decision?.kind === 'action') {
      this.searchToTop = undefined;
      this.opponentDrew = false;
    }
    if (view.privateDeckTop) this.for(this.seat).top[0] = view.privateDeckTop.face.cardId;
  }
  private observeCopies(cards: string[]) {
    const counts = new Map<string, number>();
    for (const id of cards) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const [id, n] of counts) this.beliefs.see(id, n);
  }
  inspectedZones(
    d: VisibleDecision,
    owner: string,
    zones: ('deck' | 'hand')[],
    deckCount: number,
    handCount: number,
  ) {
    const cards = d.inspectedCards.map(c => c.face.cardId);
    if (owner !== this.seat) this.observeCopies(cards);
    const info = this.for(owner);
    for (const zone of zones) {
      if (zone === 'hand') info.hand = cards.splice(0, handCount);
      else {
        // Multi-zone searches always shuffle the deck. Do not retain
        // the search presentation order as a future draw order.
        cards.splice(0, deckCount);
        info.top = [];
        info.bottom = [];
      }
    }
    this.searching = undefined;
  }
  // The trusted inspection adapter supplies the destination from the
  // acting player's instruction. Card identities only come from the view.
  inspected(
    d: VisibleDecision,
    owner: string,
    zone: 'hand' | 'resources' | 'deck' | 'search' | 'deck-top' | 'arrange',
  ) {
    const cards = d.inspectedCards;
    if (!cards.length) return;
    const info = this.for(owner);
    if (owner !== this.seat) this.observeCopies(cards.map(card => card.face.cardId));
    if (zone === 'arrange') this.arrangingOwner = owner;
    else if (zone === 'hand') info.hand = cards.map(c => c.face.cardId);
    else if (zone === 'resources') for (const c of cards) info.resources.set(c.id, c.face.cardId);
    else {
      if (zone !== 'deck') this.searching = { owner, keepOnTop: zone === 'deck-top' };
      info.top.splice(0, cards.length, ...cards.map(c => c.face.cardId));
    }
  }
  acted(view: GameView, move: Move) {
    const d = view.decision!;
    if (d.kind === 'trigger-player' && d.options[move.option]?.playerId !== this.seat)
      this.pendingDrawOrder = false;
    if (d.kind === 'search') {
      if (!this.searching) return;
      const { owner, keepOnTop } = this.searching;
      const memory = this.for(owner);
      const picked = new Set(move.picks.map(i => d.selection!.cards[i]!));
      const block = d.inspectedCards.filter(c => !picked.has(c.id)).map(c => c.face.cardId);
      memory.top = keepOnTop
        ? d.inspectedCards.filter(c => picked.has(c.id)).map(c => c.face.cardId)
        : [];
      memory.bottom.push(...Array<readonly string[]>(block.length).fill(block));
      if (!keepOnTop && memory.deckCount !== undefined) memory.deckCount -= picked.size;
      this.searching = undefined;
      return;
    }
    const kind = d.effect;
    if (
      !kind ||
      !['order-top-of-deck', 'order-bottom-of-deck', 'look-discard', 'choose-deck-bottom'].includes(
        kind,
      )
    )
      return;
    const ids = d.inspectedCards.map(c => c.id);
    const cards = new Map(d.inspectedCards.map(c => [c.id, c.face.cardId]));
    const other = kind === 'order-top-of-deck' || kind === 'order-bottom-of-deck';
    const owner = this.arrangingOwner ?? this.arrangement?.owner ?? this.seat;
    const m = this.for(owner);
    if (
      !other ||
      !this.arrangement ||
      this.arrangement.owner !== owner ||
      ids.some(id => !this.arrangement!.faces.has(id))
    ) {
      const picked = new Set(move.picks.map(i => d.selection!.cards[i]!));
      const bottom =
        kind === 'choose-deck-bottom'
          ? ids.filter(id => picked.has(id))
          : kind === 'order-bottom-of-deck'
            ? [...ids]
            : [];
      const top = ids.filter(id => !picked.has(id) && !bottom.includes(id));
      if (kind === 'look-discard' && m.deckCount !== undefined) m.deckCount -= picked.size;
      this.arrangement = { owner, top, bottom, faces: cards };
      if (kind !== 'order-bottom-of-deck') m.top = top.map(id => cards.get(id)!);
      m.bottom.push(...bottom.map(id => cards.get(id)!));
    }
    if (other) {
      const arr = this.arrangement;
      const target = d.options[move.option]!.cards[0]!;
      const group = kind === 'order-top-of-deck' ? arr.top : arr.bottom;
      const options = new Set(d.options.map(o => o.cards[0]));
      const at = group.findIndex(id => options.has(id));
      const index = group.indexOf(target);
      if (at >= 0 && index >= 0) {
        group.splice(index, 1);
        group.splice(at, 0, target);
        const ordered = group.map(id => arr.faces.get(id)!);
        if (group === arr.top) m.top = ordered;
        else m.bottom.splice(-ordered.length, ordered.length, ...ordered);
      }
    }
    this.arrangingOwner = undefined;
  }
}
