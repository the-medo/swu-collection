CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX IF EXISTS "deck-name_idx";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deck_search_name_trgm_idx" ON "deck" USING gin ((case when octet_length("name") = length("name") then "name"
    else translate(regexp_replace(normalize("name", NFD), U&'[\0300-\036f]', '', 'g'), 'łŁøØđĐ', 'lLoOdD') end) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_deck_deck_idx" ON "tournament_deck" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_deck_search_nickname_trgm_idx" ON "tournament_deck" USING gin ((case when octet_length("melee_player_username") = length("melee_player_username") then "melee_player_username"
    else translate(regexp_replace(normalize("melee_player_username", NFD), U&'[\0300-\036f]', '', 'g'), 'łŁøØđĐ', 'lLoOdD') end) gin_trgm_ops);