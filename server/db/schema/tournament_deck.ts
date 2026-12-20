import { pgTable, varchar, integer, boolean, uuid, primaryKey, index } from 'drizzle-orm/pg-core';
import { tournament } from './tournament.ts';
import { relations, sql } from 'drizzle-orm';
import { searchText } from '../searchText.ts';
import { deck } from './deck.ts';
import type { InferSelectModel } from 'drizzle-orm';

// Tournament Deck Schema
export const tournamentDeck = pgTable(
  'tournament_deck',
  {
    tournamentId: uuid('tournament_id')
      .notNull()
      .references(() => tournament.id),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => deck.id),
    placement: integer('placement'),
    topRelativeToPlayerCount: boolean('top_relative_to_player_count').notNull(),
    recordWin: integer('record_win').notNull(),
    recordLose: integer('record_lose').notNull(),
    recordDraw: integer('record_draw').notNull(),
    points: integer('points').notNull(),
    meleeDecklistGuid: varchar('melee_decklist_guid', { length: 255 }),
    meleePlayerUsername: varchar('melee_player_username', { length: 255 }),
  },
  table => {
    return {
      deckIdx: index('tournament_deck_deck_idx').on(table.deckId),
      nicknameIdx: index('tournament_deck_search_nickname_trgm_idx').using(
        'gin',
        sql`${searchText(table.meleePlayerUsername)} gin_trgm_ops`,
      ),
      pk: primaryKey({ columns: [table.tournamentId, table.deckId] }),
    };
  },
);

// Tournament Deck Relations
export const tournamentDeckRelations = relations(tournamentDeck, ({ one }) => ({
  tournament: one(tournament, {
    fields: [tournamentDeck.tournamentId],
    references: [tournament.id],
  }),
}));

export type TournamentDeck = InferSelectModel<typeof tournamentDeck>;
