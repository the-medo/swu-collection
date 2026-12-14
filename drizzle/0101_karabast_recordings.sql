CREATE TABLE "karabast_recording" (
	"result_id" uuid PRIMARY KEY NOT NULL,
	"metadata" jsonb NOT NULL,
	"payload" "bytea",
	"sha256" text,
	"uploaded_bytes" integer,
	"raw_bytes" integer,
	"stored_bytes" integer,
	"positions" integer,
	"played_at" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"stats_version" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "karabast_card_stat" (
	"result_id" uuid NOT NULL,
	"card_id" text NOT NULL,
	"copies" integer,
	"sideboard" integer,
	"drawn" integer NOT NULL,
	"resourced" integer NOT NULL,
	"played" integer NOT NULL,
	"first_played" integer,
	"attacks" integer,
	"abilities" integer,
	"damage" integer,
	"paid" integer,
	"boarded_in" integer,
	"boarded_out" integer,
	CONSTRAINT "karabast_card_stat_result_id_card_id_pk" PRIMARY KEY("result_id","card_id")
);
--> statement-breakpoint
CREATE TABLE "karabast_round_stat" (
	"result_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"base_hp" integer,
	"opponent_hp" integer,
	"hand" integer NOT NULL,
	"resources" integer NOT NULL,
	"ready" integer NOT NULL,
	"actions" integer,
	"opponent_actions" integer,
	"duration_ms" integer,
	CONSTRAINT "karabast_round_stat_result_id_round_pk" PRIMARY KEY("result_id","round")
);
--> statement-breakpoint
CREATE TABLE "karabast_replay_object" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"retry_at" timestamp with time zone,
	"result_id" uuid,
	CONSTRAINT "karabast_replay_object_result_id_unique" UNIQUE("result_id")
);
--> statement-breakpoint
ALTER TABLE "karabast_recording" ADD CONSTRAINT "karabast_recording_result_id_game_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."game_result"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karabast_card_stat" ADD CONSTRAINT "karabast_card_stat_result_id_karabast_recording_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."karabast_recording"("result_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karabast_round_stat" ADD CONSTRAINT "karabast_round_stat_result_id_karabast_recording_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."karabast_recording"("result_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karabast_replay_object" ADD CONSTRAINT "karabast_replay_object_result_id_karabast_recording_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."karabast_recording"("result_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "karabast_recording_stats_version_idx" ON "karabast_recording" USING btree ("stats_version","result_id");--> statement-breakpoint
CREATE INDEX "karabast_recording_local_idx" ON "karabast_recording" USING btree ("result_id") WHERE "karabast_recording"."payload" IS NOT NULL;