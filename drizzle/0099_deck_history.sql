CREATE TABLE "deck_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"metadata" jsonb,
	"change_note" text,
	"saved_at" timestamp,
	"automatic" boolean DEFAULT false NOT NULL,
	"saved_by" text,
	CONSTRAINT "deck_version_snapshot" CHECK (("deck_version"."saved_at" IS NULL) = ("deck_version"."metadata" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "deck_version_card" (
	"version_id" uuid NOT NULL,
	"card_id" text NOT NULL,
	"board" integer NOT NULL,
	"quantity" integer NOT NULL,
	"note" text NOT NULL,
	CONSTRAINT "deck_version_card_version_id_board_card_id_pk" PRIMARY KEY("version_id","board","card_id"),
	CONSTRAINT "deck_version_card_board" CHECK ("deck_version_card"."board" IN (1, 2)),
	CONSTRAINT "deck_version_card_quantity" CHECK ("deck_version_card"."quantity" >= 0)
);
--> statement-breakpoint
ALTER TABLE "game_result" ADD COLUMN "deck_version_id" uuid;--> statement-breakpoint
ALTER TABLE "karabast_lobby_match" ADD COLUMN "deck_version_id" uuid;--> statement-breakpoint
ALTER TABLE "team_deck" ADD COLUMN "owner_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team_member" ADD COLUMN "allow_team_deck_edits" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deck_version" ADD CONSTRAINT "deck_version_deck_id_deck_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."deck"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_version" ADD CONSTRAINT "deck_version_saved_by_user_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_version_card" ADD CONSTRAINT "deck_version_card_version_id_deck_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."deck_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deck_version_saved_by_idx" ON "deck_version" USING btree ("saved_by");--> statement-breakpoint
CREATE UNIQUE INDEX "deck_version_number_idx" ON "deck_version" USING btree ("deck_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "deck_version_open_idx" ON "deck_version" USING btree ("deck_id") WHERE "deck_version"."saved_at" IS NULL;--> statement-breakpoint
CREATE INDEX "deck_version_card_id_idx" ON "deck_version_card" USING btree ("card_id");--> statement-breakpoint
ALTER TABLE "game_result" ADD CONSTRAINT "game_result_deck_version_id_deck_version_id_fk" FOREIGN KEY ("deck_version_id") REFERENCES "public"."deck_version"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karabast_lobby_match" ADD CONSTRAINT "karabast_lobby_match_deck_version_id_deck_version_id_fk" FOREIGN KEY ("deck_version_id") REFERENCES "public"."deck_version"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_result_deck_version_idx" ON "game_result" USING btree ("deck_version_id");--> statement-breakpoint
CREATE INDEX "karabast_lobby_match_deck_version_idx" ON "karabast_lobby_match" USING btree ("deck_version_id");