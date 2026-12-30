import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tournament } from './tournament.ts';
import { tournamentDeck } from './tournament_deck.ts';
import { tournamentMatch } from './tournament_match.ts';

// Public tournament DTOs and blob exports select entire rows. Keep identity data separate.
export const meleePlayer = pgTable('melee_player', {
  id: uuid('id').primaryKey().defaultRandom(),
  meleeUserId: uuid('melee_user_id').notNull().unique(),
});

// Keep the receipt even after a later tournament clear. The immutable evidence
// file supplies event, deck and account keys by line number during recovery.
export const meleeBackfillEntry = pgTable(
  'melee_backfill_entry',
  {
    digest: text('digest').notNull(),
    line: integer('line').notNull(),
    appearanceId: uuid('appearance_id').notNull().unique(),
    createdPlayerId: uuid('created_player_id'),
    appliedXid: text('applied_xid').notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
    revertedAt: timestamp('reverted_at', { withTimezone: true }),
  },
  t => [primaryKey({ columns: [t.digest, t.line] })],
);

export const meleeAppearance = pgTable(
  'melee_appearance',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tournamentId: uuid('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade' }),
    meleeTournamentId: text('melee_tournament_id').notNull(),
    entrantId: integer('entrant_id'),
    playerId: uuid('player_id').references(() => meleePlayer.id),
    originalLabel: text('original_label').notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull().defaultNow(),
    // Freeze automatic resolution if later evidence contradicts an existing association.
    conflicted: boolean('conflicted').notNull().default(false),
  },
  t => [
    unique('melee_appearance_entrant').on(t.tournamentId, t.entrantId),
    unique('melee_appearance_event').on(t.tournamentId, t.id),
    index('melee_appearance_player_idx').on(t.playerId, t.tournamentId),
  ],
);

export const meleeAppearanceDeck = pgTable(
  'melee_appearance_deck',
  {
    tournamentId: uuid('tournament_id').notNull(),
    deckId: uuid('deck_id').notNull(),
    appearanceId: uuid('appearance_id').notNull(),
    decklistGuid: text('decklist_guid'),
  },
  t => [
    primaryKey({ columns: [t.tournamentId, t.deckId] }),
    foreignKey({
      name: 'melee_appearance_deck_entry_fk',
      columns: [t.tournamentId, t.deckId],
      foreignColumns: [tournamentDeck.tournamentId, tournamentDeck.deckId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'melee_appearance_deck_event_fk',
      columns: [t.tournamentId, t.appearanceId],
      foreignColumns: [meleeAppearance.tournamentId, meleeAppearance.id],
    }).onDelete('cascade'),
    index('melee_appearance_deck_appearance_idx').on(t.appearanceId),
  ],
);

export const meleeAppearanceMatch = pgTable(
  'melee_appearance_match',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => tournamentMatch.id, { onDelete: 'cascade' }),
    side: integer('side').notNull(),
    appearanceId: uuid('appearance_id')
      .notNull()
      .references(() => meleeAppearance.id, { onDelete: 'cascade' }),
  },
  t => [
    primaryKey({ columns: [t.matchId, t.side] }),
    check('melee_match_side', sql`${t.side} in (1, 2)`),
    index('melee_appearance_match_appearance_idx').on(t.appearanceId),
  ],
);

export const meleeNameObservation = pgTable(
  'melee_name_observation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    appearanceId: uuid('appearance_id')
      .notNull()
      .references(() => meleeAppearance.id, { onDelete: 'cascade' }),
    source: text('source')
      .notNull()
      .$type<'standing' | 'pairing' | 'decklist' | 'details' | 'previous'>(),
    username: text('username'),
    displayName: text('display_name'),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull().defaultNow(),
  },
  t => [
    unique('melee_name_observation_key')
      .on(t.appearanceId, t.source, t.username, t.displayName)
      .nullsNotDistinct(),
  ],
);
