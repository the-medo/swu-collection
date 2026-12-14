CREATE TABLE "karabast_recording" (
	"result_id" uuid PRIMARY KEY NOT NULL,
	"metadata" jsonb NOT NULL,
	"payload" "bytea" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "karabast_recording" ADD CONSTRAINT "karabast_recording_result_id_game_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."game_result"("id") ON DELETE cascade ON UPDATE no action;