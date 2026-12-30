CREATE TABLE "melee_backfill_entry" (
	"digest" text NOT NULL,
	"line" integer NOT NULL,
	"appearance_id" uuid NOT NULL,
	"created_player_id" uuid,
	"applied_xid" text NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reverted_at" timestamp with time zone,
	CONSTRAINT "melee_backfill_entry_digest_line_pk" PRIMARY KEY("digest","line"),
	CONSTRAINT "melee_backfill_entry_appearance_id_unique" UNIQUE("appearance_id")
);
