CREATE TABLE "melee_appearance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"melee_tournament_id" text NOT NULL,
	"entrant_id" integer,
	"player_id" uuid,
	"original_label" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conflicted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "melee_appearance_entrant" UNIQUE("tournament_id","entrant_id"),
	CONSTRAINT "melee_appearance_event" UNIQUE("tournament_id","id")
);
--> statement-breakpoint
CREATE TABLE "melee_appearance_deck" (
	"tournament_id" uuid NOT NULL,
	"deck_id" uuid NOT NULL,
	"appearance_id" uuid NOT NULL,
	"decklist_guid" text,
	CONSTRAINT "melee_appearance_deck_tournament_id_deck_id_pk" PRIMARY KEY("tournament_id","deck_id")
);
--> statement-breakpoint
CREATE TABLE "melee_appearance_match" (
	"match_id" uuid NOT NULL,
	"side" integer NOT NULL,
	"appearance_id" uuid NOT NULL,
	CONSTRAINT "melee_appearance_match_match_id_side_pk" PRIMARY KEY("match_id","side"),
	CONSTRAINT "melee_match_side" CHECK ("melee_appearance_match"."side" in (1, 2))
);
--> statement-breakpoint
CREATE TABLE "melee_name_observation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"appearance_id" uuid NOT NULL,
	"source" text NOT NULL,
	"username" text,
	"display_name" text,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "melee_name_observation_key" UNIQUE NULLS NOT DISTINCT("appearance_id","source","username","display_name")
);
--> statement-breakpoint
CREATE TABLE "melee_player" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"melee_user_id" uuid NOT NULL,
	CONSTRAINT "melee_player_melee_user_id_unique" UNIQUE("melee_user_id")
);
--> statement-breakpoint
ALTER TABLE "melee_appearance" ADD CONSTRAINT "melee_appearance_tournament_id_tournament_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournament"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "melee_appearance" ADD CONSTRAINT "melee_appearance_player_id_melee_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."melee_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "melee_appearance_deck" ADD CONSTRAINT "melee_appearance_deck_entry_fk" FOREIGN KEY ("tournament_id","deck_id") REFERENCES "public"."tournament_deck"("tournament_id","deck_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "melee_appearance_deck" ADD CONSTRAINT "melee_appearance_deck_event_fk" FOREIGN KEY ("tournament_id","appearance_id") REFERENCES "public"."melee_appearance"("tournament_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "melee_appearance_match" ADD CONSTRAINT "melee_appearance_match_match_id_tournament_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."tournament_match"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "melee_appearance_match" ADD CONSTRAINT "melee_appearance_match_appearance_id_melee_appearance_id_fk" FOREIGN KEY ("appearance_id") REFERENCES "public"."melee_appearance"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "melee_name_observation" ADD CONSTRAINT "melee_name_observation_appearance_id_melee_appearance_id_fk" FOREIGN KEY ("appearance_id") REFERENCES "public"."melee_appearance"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "melee_appearance_player_idx" ON "melee_appearance" USING btree ("player_id","tournament_id");--> statement-breakpoint
CREATE INDEX "melee_appearance_deck_appearance_idx" ON "melee_appearance_deck" USING btree ("appearance_id");--> statement-breakpoint
CREATE INDEX "melee_appearance_match_appearance_idx" ON "melee_appearance_match" USING btree ("appearance_id");