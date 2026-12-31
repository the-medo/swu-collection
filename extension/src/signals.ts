import type { Frame, GameAction, Seat, Signals } from '../../shared/karabast/recording.ts';

export interface GameFeed {
  roundNumber?: number;
  newMessages?: { message?: unknown }[];
  messageOffset?: number;
  totalMessages?: number;
  animationEpoch?: number;
  animationOffset?: number;
  totalAnimations?: number;
  animationsTruncated?: boolean;
  newAnimations?: {
    kind: string;
    cardId: string;
    seq: number;
    batch: number;
    sourceCardIds?: string[];
    amount?: number;
  }[];
}

function natural(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}
export function round(n: unknown) {
  return natural(n) && n > 0 && n <= 500 ? n : undefined;
}

// GameChat emits typed placeholders interleaved with formatting fragments.
// Never forward those fragments, player names, chat or the original packet.
export function readSignals(
  game: GameFeed,
  frame: Frame,
  prior: Frame | undefined,
  mine: string,
  other: string,
): Signals {
  const visible = new Set([...frame.cards, ...(prior?.cards ?? [])].map(c => c.ref));
  const actorOf = (part: unknown): Seat | null => {
    if (
      !part ||
      typeof part !== 'object' ||
      !('type' in part) ||
      part.type !== 'player' ||
      !('id' in part)
    )
      return null;
    return part.id === mine ? 'p1' : part.id === other ? 'p2' : null;
  };
  const cardOf = (part: unknown) => {
    if (
      !part ||
      typeof part !== 'object' ||
      !('type' in part) ||
      part.type !== 'card' ||
      !('uuid' in part)
    )
      return;
    if (typeof part.uuid === 'string' && visible.has(part.uuid)) return part.uuid;
  };
  const base = (seat: Seat) => frame.cards.find(c => c.kind === 'base' && c.player === seat)?.ref;
  const actions: GameAction[] = [];
  const boardRound = round(game.roundNumber);
  const signals: Signals = {
    actions,
    round: boardRound,
    epoch: natural(game.animationEpoch) ? game.animationEpoch : undefined,
    messageOffset: natural(game.messageOffset) ? game.messageOffset : undefined,
    totalMessages: natural(game.totalMessages) ? game.totalMessages : undefined,
    animationOffset: natural(game.animationOffset) ? game.animationOffset : undefined,
    totalAnimations: natural(game.totalAnimations) ? game.totalAnimations : undefined,
    truncated: game.animationsTruncated === true || undefined,
  };
  const messages = Array.isArray(game.newMessages) ? game.newMessages : [];
  for (const [i, entry] of messages.entries()) {
    const raw = entry?.message;
    const alert = raw && typeof raw === 'object' && 'alert' in raw ? raw.alert : null;
    const parts = alert && typeof alert === 'object' && 'message' in alert ? alert.message : raw;
    if (!Array.isArray(parts) || !parts.length || parts[0]?.type === 'playerChat') continue;
    const logIndex = signals.messageOffset === undefined ? undefined : signals.messageOffset + i;
    const actor = actorOf(parts[0]);
    const text = parts.filter(p => typeof p === 'string').join('');
    if (alert) {
      const phase = /^Round: (\d+) - (?:Additional )?(?:Action|Regroup) Phase/i.exec(text);
      if (phase && !boardRound) signals.round = round(Number(phase[1]));
      if (
        actor &&
        (/^ has rolled back to /.test(text) ||
          text.endsWith(' and rolled back to the start of the action'))
      ) {
        const target = /phase \(round (\d+)\)/.exec(text);
        signals.rollback = {
          actor,
          logIndex,
          round: round(Number(target?.[1])),
          kind: target
            ? 'phase'
            : text.includes('bookmark')
              ? 'bookmark'
              : text.includes('action')
                ? 'action'
                : 'unknown',
        };
      }
      continue;
    }
    if (!actor) continue;
    if (text === ' will mulligan' || text === ' will keep their hand') {
      actions.push({
        type: 'mulligan',
        actor,
        logIndex,
        decision: text === ' will mulligan' ? 'redraw' : 'keep',
      });
      continue;
    }
    const type =
      parts[1] === ' plays '
        ? 'play'
        : parts[1] === ' uses '
          ? 'ability'
          : parts[1] === ' attacks '
            ? 'attack'
            : null;
    if (!type) continue;
    // The attack template is player, attacks, one or more targets, with, attacker.
    const withAt =
      type === 'attack' ? parts.findIndex(p => typeof p === 'string' && p.endsWith(' with ')) : -1;
    const source = cardOf(parts[type === 'attack' ? withAt + 1 : 2]);
    if (!source) continue;
    const targets = new Set<string>();
    const stop = type === 'attack' ? withAt : parts.length;
    let effect = type === 'attack';
    for (let j = type === 'attack' ? 2 : 3; j < stop; j++) {
      const part = parts[j];
      if (typeof part === 'string' && /(?: to |attaching it to |targeting )/.test(part))
        effect = true;
      if (!effect) continue;
      const player = actorOf(part);
      const ref =
        player && String(parts[j + 1]).startsWith("'s base")
          ? base(player)
          : typeof part === 'string' && part.includes('their base')
            ? base(actor)
            : cardOf(part);
      if (ref) targets.add(ref);
    }
    const paid = Number(/(?:paying|paid) (\d+) resources?\b/i.exec(text)?.[1]);
    actions.push({
      type,
      actor,
      logIndex,
      source,
      targets: [...targets].slice(0, 100),
      paid: natural(paid) && paid <= 500 ? paid : undefined,
    });
  }
  for (const a of Array.isArray(game.newAnimations) ? game.newAnimations : []) {
    if (!a || !natural(a.seq) || !natural(a.batch) || !visible.has(a.cardId)) continue;
    const fields = { seq: a.seq, batch: a.batch, target: a.cardId };
    if (a.kind === 'defeat') actions.push({ type: 'defeat', ...fields });
    if (a.kind === 'damage' && natural(a.amount) && a.amount <= 500) {
      const sources = Array.isArray(a.sourceCardIds)
        ? a.sourceCardIds.filter(id => visible.has(id)).slice(0, 100)
        : [];
      actions.push({ type: 'damage', ...fields, sources, amount: a.amount });
    }
  }
  if (actions.length > 256) {
    signals.truncated = true;
    actions.length = 256;
  }
  return signals;
}
