-- Run as the database owner after migrations, in the SWUBASE database.
-- Create the swubase_mcp login and set its password separately (see docs/mcp.md).
GRANT CONNECT ON DATABASE :"DBNAME" TO swubase_mcp;
GRANT USAGE ON SCHEMA public TO swubase_mcp;
GRANT SELECT (id, banned, ban_expires) ON "user" TO swubase_mcp;
GRANT SELECT (id, user_id, expires_at) ON session TO swubase_mcp;
GRANT SELECT (user_id, client_id, scopes, resources, created_at) ON oauth_consent TO swubase_mcp;
GRANT SELECT (client_id, disabled) ON oauth_client TO swubase_mcp;
GRANT SELECT (client_id, resource_id) ON oauth_client_resource TO swubase_mcp;
GRANT SELECT (identifier, disabled) ON oauth_resource TO swubase_mcp;
GRANT SELECT (id, user_id, name, description, format, public, leader_card_id_1,
  leader_card_id_2, base_card_id, card_pool_id, created_at, updated_at) ON deck TO swubase_mcp;
GRANT SELECT (deck_id, card_id, board, quantity) ON deck_card TO swubase_mcp;
GRANT SELECT (deck_id, card_pool_number, location) ON card_pool_deck_cards TO swubase_mcp;
GRANT SELECT (card_pool_id, card_pool_number, card_id) ON card_pool_cards TO swubase_mcp;
-- Apply the main app's existing link/team folder-sharing access rule.
GRANT SELECT (id, parent_id, user_id) ON deck_folder TO swubase_mcp;
GRANT SELECT (deck_id, folder_id) ON deck_folder_deck TO swubase_mcp;
GRANT SELECT (folder_id, user_id, audience, team_id) ON deck_folder_share TO swubase_mcp;
GRANT SELECT (team_id, user_id) ON team_member TO swubase_mcp;
-- Drizzle includes DEFAULT for the other usage columns in its INSERT statement.
GRANT SELECT (id, user_id, started_at),
  INSERT (id, user_id, client_id, tool, started_at, outcome, result_count, duration_ms),
  UPDATE (outcome, result_count, duration_ms) ON mcp_tool_usage TO swubase_mcp;

-- Article ownership, drafts, revisions and public indexes. Authentication and
-- entitlement rows remain read-only; narrowly scoped functions supply row locks.
GRANT SELECT (display_name, image) ON "user" TO swubase_mcp;
GRANT EXECUTE ON FUNCTION public.mcp_lock_user(text), public.mcp_prepare_image_quota(text) TO swubase_mcp;
GRANT SELECT, INSERT ON creation TO swubase_mcp;
GRANT UPDATE (draft, revision, updated_at, manually_edited_fields, published,
  published_revision, published_at, public_updated_at, published_manually_edited_fields,
  creator_id, owner_user_id, ownership_revision) ON creation TO swubase_mcp;
GRANT SELECT, INSERT, DELETE ON creation_revision, creation_tag, creation_reference TO swubase_mcp;
GRANT SELECT ON creator_profile, creator_member TO swubase_mcp;
-- Scoped publication checks preserve explicit links to claimed, unlisted decks.
GRANT SELECT (deck_id) ON creator_claimed_deck TO swubase_mcp;
GRANT UPDATE (updated_at) ON creator_profile TO swubase_mcp;
GRANT SELECT, INSERT ON creator_publishing_request, mcp_mutation TO swubase_mcp;
GRANT SELECT ON preview_card, meta, tournament, tournament_type, tournament_deck,
  tournament_match, tournament_group, tournament_group_tournament, format TO swubase_mcp;
GRANT SELECT (id, user_id, name, visibility, type, status, archived_at, updated_at)
  ON card_pools TO swubase_mcp;
GRANT SELECT (id, user_id, title, visibility, created_at) ON user_album TO swubase_mcp;
GRANT SELECT ON user_file_storage, user_file TO swubase_mcp;
GRANT INSERT ON user_file TO swubase_mcp;
GRANT SELECT ON melee_connection, user_melee_tournaments, user_melee_tournament_sync TO swubase_mcp;
-- Report and history matching only. Keep alias observations and ownership writes private.
GRANT SELECT (id, melee_user_id) ON melee_player TO swubase_mcp;
GRANT SELECT (id, player_id, melee_tournament_id, conflicted) ON melee_appearance TO swubase_mcp;
GRANT SELECT (tournament_id, deck_id, appearance_id, decklist_guid) ON melee_appearance_deck TO swubase_mcp;
GRANT INSERT, UPDATE, DELETE ON user_melee_tournaments, user_melee_tournament_sync TO swubase_mcp;

-- Collection ownership: read-only, without private notes, prices or secondary amounts.
GRANT SELECT (id, user_id, title, collection_type, public, for_sale, for_decks, updated_at) ON collection TO swubase_mcp;
GRANT SELECT (collection_id, card_id, variant_id, foil, condition, language, amount) ON collection_card TO swubase_mcp;

-- Normal deck authoring. Ownership/limited-deck policy is enforced by the tools.
GRANT INSERT ON deck, deck_card, deck_information TO swubase_mcp;
GRANT UPDATE (name, description, format, public, leader_card_id_1, leader_card_id_2, base_card_id, updated_at) ON deck TO swubase_mcp;
GRANT UPDATE (quantity), DELETE ON deck_card TO swubase_mcp;
GRANT SELECT (deck_id), UPDATE (aspect_command, aspect_vigilance, aspect_aggression, aspect_cunning, aspect_heroism, aspect_villainy, base_aspect, base_special_name) ON deck_information TO swubase_mcp;
-- The existing AFTER INSERT deck trigger creates its empty discussion/binding.
GRANT INSERT (type), SELECT (id) ON discussion TO swubase_mcp;
GRANT INSERT (deck_id, discussion_id) ON deck_discussion TO swubase_mcp;

-- Pool inventory and bounded metadata; no pool writes.
GRANT SELECT (set, description, custom, edited, created_at) ON card_pools TO swubase_mcp;

-- Account-scoped summaries of the existing MCP ledger; no prompts or tokens.
GRANT SELECT (client_id, tool, outcome, result_count, duration_ms) ON mcp_tool_usage TO swubase_mcp;

-- Previous layouts are read-only. Link replacement runs inside a transaction
-- with a locked parent. No canvas deletes or direct token or image reads.
-- The service supplies the authenticated owner to the token lookup function.
GRANT SELECT (id,user_id,title,document,revision,updated_at), INSERT,
  UPDATE (title,document,revision,updated_at) ON canvas TO swubase_mcp;
GRANT SELECT ON canvas_version TO swubase_mcp;
GRANT SELECT, INSERT, DELETE, UPDATE (name) ON canvas_snapshot TO swubase_mcp;
GRANT SELECT (canvas_id,scope,slide_count,page_id,live_revision,created_at), INSERT, DELETE ON canvas_share TO swubase_mcp;
GRANT INSERT ON canvas_share_slide TO swubase_mcp;
GRANT EXECUTE ON FUNCTION public.canvas_share_bytes(text), public.mcp_canvas_link_token(text,uuid) TO swubase_mcp;

-- Read snapshots with the current parent access rule. Card notes remain private.
-- Saving a version runs on the owner service to preserve notes without granting them.
GRANT SELECT (id, deck_id, version_number, metadata, saved_at, automatic, change_note)
  ON deck_version TO swubase_mcp;
GRANT SELECT (version_id, card_id, board, quantity) ON deck_version_card TO swubase_mcp;

-- Read stored quote fields only. Vendor refresh and references stay outside MCP.
GRANT SELECT (card_id, variant_id) ON card_standard_variant TO swubase_mcp;
GRANT SELECT (card_id, variant_id, source_type, updated_at, price, data)
  ON card_variant_price TO swubase_mcp;
