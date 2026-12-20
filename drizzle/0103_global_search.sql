CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX "deck-name_idx";--> statement-breakpoint
CREATE INDEX "deck_name_trgm_idx" ON "deck" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "tournament_deck_deck_idx" ON "tournament_deck" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "tournament_deck_nickname_trgm_idx" ON "tournament_deck" USING gin ("melee_player_username" gin_trgm_ops);