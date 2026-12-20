DROP INDEX "deck_name_trgm_idx";--> statement-breakpoint
DROP INDEX "tournament_deck_nickname_trgm_idx";--> statement-breakpoint
CREATE INDEX "deck_search_name_trgm_idx" ON "deck" USING gin ((case when octet_length("name") = length("name") then "name"
    else translate(regexp_replace(normalize("name", NFD), U&'[\0300-\036f]', '', 'g'), 'łŁøØđĐ', 'lLoOdD') end) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "tournament_deck_search_nickname_trgm_idx" ON "tournament_deck" USING gin ((case when octet_length("melee_player_username") = length("melee_player_username") then "melee_player_username"
    else translate(regexp_replace(normalize("melee_player_username", NFD), U&'[\0300-\036f]', '', 'g'), 'łŁøØđĐ', 'lLoOdD') end) gin_trgm_ops);