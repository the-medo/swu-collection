import { isDeepStrictEqual } from 'node:util';
import type { GameState, Trigger } from '../../engine/model.ts';
import { opponent } from '../../engine/state.ts';
import type { Projector } from '../../projection/projector.ts';
import type { GameView } from '../../view/types.ts';
import {
  inspectionIds,
  pendingCreditPlayCards,
  seatInputs,
  supply,
  type WorldReader,
} from '../determinize.ts';
import { encode } from '../nn/encode.ts';
import { pack } from '../nn/wire.ts';
import { profile, type Profile } from '../profile.ts';
import { expand, type Deck } from './decks.ts';
import { options } from '../moves.ts';
import { seeded } from '../random.ts';

const plans = new WeakMap<Deck, { plan: Profile; deck: string[] }>();

// Additional differential check on the actual decision stream, including
// suspensions. Keep owners, public resource exhaustion, deck composition,
// active inspections and all known slots intact. Never submit the alternate
// position to the host. The independent two-agent policy check also runs
// before every batch.
export function auditHidden(
  reader: WorldReader,
  state: GameState,
  seat: string,
  p: Projector,
  view: GameView,
) {
  const me = state.players[seat]!,
    foe = opponent(state, seat),
    other = state.players[foe]!;
  const known = new Set(inspectionIds(state, seat, view));
  if (view.privateDeckTop && me.deck.length) known.add(me.deck[0]!);
  if (state.playPayment) known.add(state.playPayment.source.instanceId);
  for (const { id } of pendingCreditPlayCards(state)) known.add(id);
  const privateChoices = other.hand.filter(id => !known.has(id));
  if (view.cards.some(c => c.owner === foe && c.zone === 'hand' && c.face))
    for (const id of other.hand) known.add(id);
  const hidden = [...me.deck, ...other.deck, ...other.hand, ...other.resources].filter(
    id => !known.has(id),
  );
  const alternate = { ...state, cards: { ...state.cards } };
  let changed = 0;
  for (const owner of state.seats) {
    const cards = hidden.map(id => state.cards[id]!).filter(c => c.owner === owner);
    for (const [i, card] of cards.entries()) {
      const cardId = cards[(i + 1) % cards.length]!.cardId;
      if (cardId === card.cardId) continue;
      changed++;
      alternate.cards[card.instanceId] = { ...card, cardId };
    }
  }
  // A secret selection can change without any card changing its face.
  // Vary the bound hand slots as well as the hidden titles. A previous
  // disclosure of a slot's title cannot disclose a later private choice.
  const hand = privateChoices;
  if (
    hand.length > 1 &&
    state.execution.frames.some(
      f => 'groups' in f || 'bindings' in f || (f.kind === 'damage' && f.simultaneous?.hand.length),
    )
  ) {
    const frames = structuredClone(state.execution.frames);
    const visited = new Set<object>();
    for (const f of frames) {
      const privateRefs = [
        ...('groups' in f ? Object.values(f.groups ?? {}).flat() : []),
        ...('bindings' in f ? Object.values(f.bindings ?? {}) : []),
        ...(f.kind === 'damage' ? (f.simultaneous?.hand ?? []) : []),
      ];
      for (const ref of privateRefs) {
        if (!ref || visited.has(ref)) continue;
        visited.add(ref);
        const i = hand.indexOf(ref.instanceId);
        if (i < 0) continue;
        const old = state.cards[ref.instanceId]!;
        if (ref.incarnation !== old.incarnation || ref.visibility !== old.visibility) continue;
        const card = alternate.cards[hand[(i + 1) % hand.length]!]!;
        Object.assign(ref, {
          instanceId: card.instanceId,
          cardId: card.cardId,
          incarnation: card.incarnation,
          visibility: card.visibility,
        });
        changed++;
      }
    }
    alternate.execution = { ...state.execution, frames };
  }
  // Changing a privately drawn face can remove a trigger altogether.
  // Independently vary its existence, including the host allocation gap.
  const keep = (t: Trigger) =>
    !(
      t.playerId === foe &&
      t.source.zone === 'hand' &&
      state.facts.some(
        f =>
          f.type === 'triggered' &&
          f.audience !== 'public' &&
          !f.audience.includes(seat) &&
          f.cards.some(
            r =>
              r.instanceId === t.source.instanceId &&
              r.visibility === t.source.visibility &&
              r.incarnation === t.source.incarnation,
          ),
      )
    );
  const pending = state.execution.pendingTriggers.filter(keep);
  if (pending.length !== state.execution.pendingTriggers.length) {
    alternate.execution = { ...alternate.execution, pendingTriggers: pending };
    alternate.nextId++;
    changed++;
  }
  // Vary the host's internal ordering flag when the acting player
  // is the only one with an observable choice. The current trigger-player
  // prompt itself is public evidence and must keep both players.
  const first = alternate.execution.frames[0];
  if (
    first?.kind === 'trigger-batch' &&
    view.decision?.kind === 'trigger' &&
    !first.chooseOne &&
    !first.chooseAny &&
    first.triggers.every(t => t.playerId === seat || (state.activePlayer !== seat && !keep(t)))
  ) {
    const frames = [...alternate.execution.frames];
    frames[0] = {
      ...first,
      triggers: first.triggers.filter(keep),
      playerId: first.playerId === null ? seat : null,
    };
    alternate.execution = { ...alternate.execution, frames };
    changed++;
  }
  if (!changed) return false;
  const alt = p.project(alternate);
  if (!isDeepStrictEqual(view, alt)) throw new Error('Hidden mutation changed the seat projection');
  const seed = state.revision ^ 0x7d235aa3;
  const a = supply(reader, state, view, seeded(seed));
  const b = supply(reader, alternate, alt, seeded(seed));
  if (!isDeepStrictEqual(a, b)) throw new Error('Hidden mutation changed the decision world');
  // Use one legal menu from the audited world, but encode the two original
  // states directly. Redaction before this comparison would hide leaks.
  const { own, belief, text } = seatInputs(reader);
  if (!plans.has(own)) plans.set(own, { plan: profile(own), deck: expand(own) });
  const { plan, deck } = plans.get(own)!;
  const legal = options(a, { seat, profile: plan, names: [], avoid: new Set() }).map(c => c.move);
  const tensors = (s: GameState) => pack(encode(s, seat, legal, deck, belief, text));
  if (!tensors(state).equals(tensors(alternate)))
    throw new Error('Hidden mutation changed seat tensors');
  return true;
}
