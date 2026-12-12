CREATE TABLE "set_batch_price_daily" (
	"batch_id" text NOT NULL,
	"source_type" text NOT NULL,
	"price_day" date NOT NULL,
	"subtotal" numeric(16, 2),
	"member_count" integer NOT NULL,
	"priced_count" integer NOT NULL,
	"membership_hash" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "set_batch_price_daily_batch_id_source_type_price_day_pk" PRIMARY KEY("batch_id","source_type","price_day"),
	CONSTRAINT "set_batch_price_source_check" CHECK ("set_batch_price_daily"."source_type" IN ('cardmarket', 'tcgplayer')),
	CONSTRAINT "set_batch_price_count_check" CHECK ("set_batch_price_daily"."member_count" > 0 AND "set_batch_price_daily"."priced_count" BETWEEN 0 AND "set_batch_price_daily"."member_count"),
	CONSTRAINT "set_batch_price_subtotal_check" CHECK (("set_batch_price_daily"."priced_count" = 0 AND "set_batch_price_daily"."subtotal" IS NULL) OR ("set_batch_price_daily"."priced_count" > 0 AND "set_batch_price_daily"."subtotal" IS NOT NULL AND "set_batch_price_daily"."subtotal" > 0))
);
--> statement-breakpoint
CREATE INDEX "set_batch_price_source_day_idx" ON "set_batch_price_daily" USING btree ("source_type","price_day");