import { sql } from 'drizzle-orm';
import {
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ReplayMetadata } from '../../../shared/karabast/recording.ts';
import { gameResult } from './game_result.ts';

const bytes = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

// The full recording is owner-only. Team playback uses a separate filtered view.
export const karabastRecording = pgTable(
  'karabast_recording',
  {
    resultId: uuid('result_id')
      .primaryKey()
      .references(() => gameResult.id, { onDelete: 'cascade' }),
    metadata: jsonb('metadata').$type<ReplayMetadata>().notNull(),
    // Null only after a verified R2 copy. Historical rows predate the size counters.
    payload: bytes('payload'),
    digest: text('sha256'),
    uploadedBytes: integer('uploaded_bytes'),
    rawBytes: integer('raw_bytes'),
    storedBytes: integer('stored_bytes'),
    positions: integer('positions'),
    playedAt: timestamp('played_at', { withTimezone: true }),
    retryAt: timestamp('retry_at', { withTimezone: true }),
    statsVersion: integer('stats_version').notNull().default(0),
  },
  t => [
    index('karabast_recording_stats_version_idx').on(t.statsVersion, t.resultId),
    index('karabast_recording_local_idx')
      .on(t.resultId)
      .where(sql`${t.payload} IS NOT NULL`),
  ],
);

// Allocate an opaque key before writing to R2. A detached row is a durable
// deletion request, including when a user or game was deleted by cascade.
export const replayObject = pgTable('karabast_replay_object', {
  id: uuid('id').primaryKey().defaultRandom(),
  retryAt: timestamp('retry_at', { withTimezone: true }),
  resultId: uuid('result_id')
    .unique()
    .references(() => karabastRecording.resultId, { onDelete: 'set null' }),
});

const parent = () =>
  uuid('result_id')
    .notNull()
    .references(() => karabastRecording.resultId, { onDelete: 'cascade' });
export const recordingCard = pgTable(
  'karabast_card_stat',
  {
    resultId: parent(),
    cardId: text('card_id').notNull(),
    copies: integer('copies'),
    sideboard: integer('sideboard'),
    drawn: integer('drawn').notNull(),
    resourced: integer('resourced').notNull(),
    played: integer('played').notNull(),
    firstPlayed: integer('first_played'),
    attacks: integer('attacks'),
    abilities: integer('abilities'),
    damage: integer('damage'),
    paid: integer('paid'),
    boardedIn: integer('boarded_in'),
    boardedOut: integer('boarded_out'),
  },
  t => [primaryKey({ columns: [t.resultId, t.cardId] })],
);

export const recordingRound = pgTable(
  'karabast_round_stat',
  {
    resultId: parent(),
    round: integer('round').notNull(),
    baseHp: integer('base_hp'),
    opponentHp: integer('opponent_hp'),
    hand: integer('hand').notNull(),
    resources: integer('resources').notNull(),
    ready: integer('ready').notNull(),
    actions: integer('actions'),
    opponentActions: integer('opponent_actions'),
    durationMs: integer('duration_ms'),
  },
  t => [primaryKey({ columns: [t.resultId, t.round] })],
);
