import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth-schema.ts';
import { deck } from './deck.ts';
import type { VersionMetadata } from '../../../types/DeckVersion.ts';

// The open row reserves a shareable ID. Until sealed, its content lives on the parent.
export const deckVersion = pgTable(
  'deck_version',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => deck.id, { onDelete: 'cascade' }),
    number: integer('version_number').notNull(),
    metadata: jsonb('metadata').$type<VersionMetadata>(),
    changeNote: text('change_note'),
    savedAt: timestamp('saved_at'),
    automatic: boolean('automatic').notNull().default(false),
    savedBy: text('saved_by').references(() => user.id, { onDelete: 'set null' }),
  },
  t => [
    index('deck_version_saved_by_idx').on(t.savedBy),
    uniqueIndex('deck_version_number_idx').on(t.deckId, t.number),
    uniqueIndex('deck_version_open_idx')
      .on(t.deckId)
      .where(sql`${t.savedAt} IS NULL`),
    check('deck_version_snapshot', sql`(${t.savedAt} IS NULL) = (${t.metadata} IS NULL)`),
  ],
);

// Absolute replacements by board. Zero removes a previously present card.
export const deckVersionCard = pgTable(
  'deck_version_card',
  {
    versionId: uuid('version_id')
      .notNull()
      .references(() => deckVersion.id, { onDelete: 'cascade' }),
    cardId: text('card_id').notNull(),
    board: integer('board').notNull(),
    quantity: integer('quantity').notNull(),
    note: text('note').notNull(),
  },
  t => [
    primaryKey({ columns: [t.versionId, t.board, t.cardId] }),
    index('deck_version_card_id_idx').on(t.cardId),
    check('deck_version_card_board', sql`${t.board} IN (1, 2)`),
    check('deck_version_card_quantity', sql`${t.quantity} >= 0`),
  ],
);

export type DeckVersion = typeof deckVersion.$inferSelect;
