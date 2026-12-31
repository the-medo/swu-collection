import { z } from 'zod';

export const maxRecordingBytes = 6 * 1024 * 1024;
export const maxFrames = 1500;
const seat = z.enum(['p1', 'p2']);
const count = z.int().min(0).max(500);
const key = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,100}$/)
  .refine(value => !Object.hasOwn(Object.prototype, value));
export const deckSchema = z.array(key).max(200).optional();
const card = z
  .strictObject({
    ref: key,
    uid: key,
    owner: seat,
    player: seat,
    zone: z.enum(['base', 'hand', 'ground', 'space', 'resources', 'discard', 'captured']),
    kind: z.enum(['leader', 'base', 'unit', 'event', 'upgrade', 'player-token']),
    leader: z.boolean().optional(),
    token: z.boolean().optional(),
    attachedTo: key.optional(),
    capturedBy: key.optional(),
    exhausted: z.boolean().optional(),
    damage: count.optional(),
    // Upgrades such as Weakness apply negative HP modifiers.
    hp: z.int().min(-500).max(500).optional(),
    power: z.int().min(-500).max(500).optional(),
    sentinel: z.boolean().optional(),
  })
  .refine(c => c.kind === 'upgrade' || (c.hp ?? 0) >= 0)
  .refine(
    c =>
      !['hand', 'resources'].includes(c.zone) ||
      (c.player === 'p1' && c.owner === 'p1') ||
      (c.zone === 'resources' &&
        c.kind === 'player-token' &&
        c.uid === 'credit' &&
        c.token === true),
    'Opponent private cards must be represented by counts only',
  );
const supplies = z
  .strictObject({
    hand: count,
    deck: count,
    resources: count,
    ready: count,
  })
  .refine(s => s.ready <= s.resources);
export const frameSchema = z
  .strictObject({
    phase: z.enum(['setup', 'action', 'regroup']),
    initiative: seat.nullable(),
    claimed: z.boolean(),
    active: seat.nullable(),
    p1: supplies,
    p2: supplies,
    cards: z.array(card).min(2).max(450),
  })
  .refine(
    f =>
      new Set(f.cards.map(c => c.ref)).size === f.cards.length &&
      ['p1', 'p2'].every(p =>
        f.cards.some(c => c.zone === 'base' && c.kind === 'base' && c.player === p),
      ),
  );
export const matchSchema = z
  .strictObject({
    bestOf: z.union([z.literal(1), z.literal(3)]),
    wins: z.int().min(0).max(2),
    losses: z.int().min(0).max(2),
    status: z.enum(['in-progress', 'complete', 'abandoned']),
    outcome: z.enum(['win', 'loss', 'draw']).nullable(),
    reason: z.enum(['score', 'forfeit', 'abandoned']).nullable(),
  })
  .refine(m => (m.status === 'complete') === (m.outcome !== null));
export const outcomeSchema = z.enum(['win', 'loss', 'draw']);
const v1 = z.strictObject({
  version: z.literal(1),
  gameId: z.uuid(),
  lobbyId: z.uuid(),
  seriesId: z.uuid(),
  gameNumber: z.int().min(1).max(100),
  format: key,
  deckUids: deckSchema,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  partial: z.boolean(),
  outcome: outcomeSchema,
  match: matchSchema,
  frames: z.array(frameSchema).min(1).max(maxFrames),
});

const index = z.int().nonnegative();
const round = z.int().min(1).max(500);
const entry = z.strictObject({
  uid: key,
  code: key,
  count: z.int().min(1).max(500),
});
const list = z
  .array(entry)
  .max(250)
  .refine(
    rows =>
      rows.reduce((total, row) => total + row.count, 0) <= 500 &&
      new Set(rows.map(row => row.code)).size === rows.length,
  );
export const compositionSchema = z
  .strictObject({
    leader: entry,
    secondLeader: entry.optional(),
    base: entry,
    main: list,
    sideboard: list,
  })
  .refine(
    d =>
      d.main.length > 0 &&
      d.leader.count === 1 &&
      d.base.count === 1 &&
      (!d.secondLeader || d.secondLeader.count === 1),
  );
const selection = z.strictObject({ deckId: z.guid(), deckVersionId: z.guid().nullable() });
// Only aggregate counters by card UID, public matchup identifiers and the
// selected list for server-side verification.
// Never accept replay frames, actions, notes or arbitrary metadata here.
export const matchupSchema = z.strictObject({
  leader: key.nullable(),
  base: key,
  opponentLeader: key.nullable(),
  opponentBase: key,
});
export const cardTotalsSchema = z
  .record(
    key,
    z.strictObject({
      drawn: count.optional(),
      played: count.optional(),
      resourced: count.optional(),
    }),
  )
  .refine(metrics => Object.keys(metrics).length <= 500);
export const summaryFields = matchupSchema.extend({
  // Omitted totals leave a prior upload alone. Null retracts the Companion
  // counters from an ending that was undone and cannot be reconstructed.
  cardMetrics: cardTotalsSchema.nullish(),
  gameId: z.uuid(),
  lobbyId: z.uuid(),
  seriesId: z.uuid(),
  gameNumber: v1.shape.gameNumber,
  format: v1.shape.format,
  startedAt: v1.shape.startedAt,
  finishedAt: v1.shape.finishedAt,
  outcome: outcomeSchema,
  roundNumber: round,
  match: matchSchema,
  selection: selection.nullable(),
  deck: compositionSchema.nullable(),
});
export const gameSummarySchema = summaryFields.refine(
  r => Date.parse(r.startedAt) <= Date.parse(r.finishedAt) && !!r.selection === !!r.deck,
);
export type GameSummary = z.infer<typeof gameSummarySchema>;

const targets = z.array(key).max(100);
const logged = { logIndex: index.optional(), actor: seat };
const animated = { seq: index, batch: index, target: key };
const action = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.enum(['play', 'attack', 'ability']),
    ...logged,
    source: key,
    targets,
    paid: count.optional(),
  }),
  z.strictObject({ type: z.literal('mulligan'), ...logged, decision: z.enum(['keep', 'redraw']) }),
  z.strictObject({ type: z.literal('damage'), ...animated, sources: targets, amount: count }),
  z.strictObject({ type: z.literal('defeat'), ...animated }),
  // A net decrease is evidence of exhaustion, not proof of a printed cost.
  z.strictObject({
    type: z.literal('resourcesExhausted'),
    actor: seat,
    amount: count,
    refs: targets,
  }),
]);
const rollback = z.strictObject({
  actor: seat.nullable(),
  kind: z.enum(['action', 'phase', 'bookmark', 'unknown']),
  round: round.optional(),
  logIndex: index.optional(),
});
export const signalsSchema = z.strictObject({
  round: round.optional(),
  rollback: rollback.optional(),
  epoch: index.optional(),
  messageOffset: index.optional(),
  totalMessages: index.optional(),
  animationOffset: index.optional(),
  totalAnimations: index.optional(),
  truncated: z.boolean().optional(),
  actions: z.array(action).max(256),
});
const position = frameSchema.safeExtend({
  at: z.iso.datetime(),
  sequence: index,
  round: round.nullable(),
  roundSource: z.enum(['karabast', 'phase', 'unknown']),
  epoch: index.optional(),
  totalMessages: index.optional(),
  totalAnimations: index.optional(),
  actions: z.array(action).max(258),
  undo: rollback.extend({ toSequence: index.nullable() }).optional(),
});
const hand = z.array(key).min(1).max(100).nullable();
const { deckUids: _legacy, ...common } = v1.shape;
export const noteSchema = z
  .string()
  .max(2000)
  .refine(value => !value.includes('\0'));
export const bookmarkLimit = 40;
const bookmark = z.strictObject({
  sequence: index,
  label: z
    .string()
    .max(100)
    .refine(value => !value.includes('\0')),
});
const v2 = z
  .strictObject({
    ...common,
    version: z.literal(2),
    note: noteSchema.optional(),
    bookmarks: z.array(bookmark).max(bookmarkLimit).optional(),
    deck: compositionSchema.nullable(),
    selection: selection.nullable(),
    sideboarding: z.strictObject({ in: list, out: list }).nullable(),
    mulligan: z.strictObject({
      original: hand,
      decision: z.enum(['keep', 'redraw']).nullable(),
      replacement: hand,
    }),
    frames: z.array(position).min(1).max(maxFrames),
  })
  .refine(r => {
    let time = Date.parse(r.startedAt),
      sequence = -1;
    const seen = new Set<number>();
    for (const frame of r.frames) {
      const at = Date.parse(frame.at);
      if (
        at < time ||
        frame.sequence <= sequence ||
        (frame.undo?.toSequence != null && !seen.has(frame.undo.toSequence) && !r.partial)
      )
        return false;
      if (frame.undo && frame.undo.toSequence === null && !r.partial) return false;
      time = at;
      sequence = frame.sequence;
      seen.add(sequence);
    }
    const bookmarked = new Set<number>();
    for (const mark of r.bookmarks ?? []) {
      if (!seen.has(mark.sequence) || bookmarked.has(mark.sequence)) return false;
      bookmarked.add(mark.sequence);
    }
    return time <= Date.parse(r.finishedAt) && (!r.selection || !!r.deck);
  });
export const recordingSchema = z.discriminatedUnion('version', [v1, v2]);
export type RecordingV2 = z.infer<typeof v2>;
export type Recording = z.infer<typeof recordingSchema>;
export type Frame = z.infer<typeof frameSchema>;
export type Position = z.infer<typeof position>;
export type Signals = z.infer<typeof signalsSchema>;
export type GameAction = Position['actions'][number];
export type Composition = z.infer<typeof compositionSchema>;
export type Seat = 'p1' | 'p2';
export type RecordedCard = Frame['cards'][number];
export type ReplayMetadata = Pick<Recording, 'seriesId' | 'gameNumber' | 'partial' | 'match'> & {
  version?: Recording['version'];
  bookmarkCount?: number;
  hasNote?: boolean;
};
export type Replay = Recording & { cardIds: Record<string, string> };

// In v2 a rollback can invalidate an earlier round two, so check the final
// round. Legacy v1 frames have no undo markers, only phase transitions.
export function reachedRoundTwo(
  recording: { version: 1; frames: Frame[] } | Pick<RecordingV2, 'version' | 'frames'>,
) {
  if (recording.version === 2) {
    const last = recording.frames.at(-1);
    return last?.phase !== 'setup' && (last?.round ?? 0) >= 2;
  }
  return recording.frames.some(
    (frame, i, frames) => frame.phase === 'action' && frames[i - 1]?.phase === 'regroup',
  );
}

export { activePositions } from './observations.ts';
