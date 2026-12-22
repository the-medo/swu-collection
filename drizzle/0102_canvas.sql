CREATE TABLE "canvas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"document" jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"background_images" jsonb,
	"background_thumbnails" jsonb,
	CONSTRAINT "canvas_revision_check" CHECK ("canvas"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "canvas_share" (
	"canvas_id" uuid PRIMARY KEY NOT NULL,
	"token" uuid DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"image" "bytea" NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"live_revision" integer,
	"page_id" uuid,
	"slide_count" integer,
	CONSTRAINT "canvas_share_token_unique" UNIQUE("token"),
	CONSTRAINT "canvas_share_kind_check" CHECK (("canvas_share"."scope" in ('page','everything') and "canvas_share"."slide_count" is null) or ("canvas_share"."scope" = 'presentation' and "canvas_share"."slide_count" is not null and "canvas_share"."slide_count" between 1 and 50 and "canvas_share"."page_id" is null)),
	CONSTRAINT "canvas_share_live_check" CHECK ("canvas_share"."live_revision" is null or ("canvas_share"."live_revision" >= 0 and ("canvas_share"."scope" = 'page') = ("canvas_share"."page_id" is not null)))
);
--> statement-breakpoint
CREATE TABLE "canvas_share_slide" (
	"token" uuid NOT NULL,
	"position" integer NOT NULL,
	"image" "bytea" NOT NULL,
	CONSTRAINT "canvas_share_slide_token_position_pk" PRIMARY KEY("token","position")
);
--> statement-breakpoint
CREATE TABLE "canvas_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"canvas_id" uuid,
	"revision" integer NOT NULL,
	"name" text NOT NULL,
	"draft" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "canvas_snapshot_name_check" CHECK (char_length("canvas_snapshot"."name") between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "canvas_version" (
	"canvas_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"document" jsonb NOT NULL,
	"saved_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "canvas_version_canvas_id_revision_pk" PRIMARY KEY("canvas_id","revision")
);
--> statement-breakpoint
ALTER TABLE "canvas" ADD CONSTRAINT "canvas_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canvas_share" ADD CONSTRAINT "canvas_share_canvas_id_canvas_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canvas_share_slide" ADD CONSTRAINT "canvas_share_slide_token_canvas_share_token_fk" FOREIGN KEY ("token") REFERENCES "public"."canvas_share"("token") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canvas_snapshot" ADD CONSTRAINT "canvas_snapshot_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canvas_snapshot" ADD CONSTRAINT "canvas_snapshot_canvas_id_canvas_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canvas_version" ADD CONSTRAINT "canvas_version_canvas_id_canvas_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "canvas_user_created_idx" ON "canvas" USING btree ("user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "canvas_snapshot_revision_idx" ON "canvas_snapshot" USING btree ("canvas_id","revision");--> statement-breakpoint
CREATE INDEX "canvas_snapshot_owner_idx" ON "canvas_snapshot" USING btree ("user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
-- Capture every writer, including the restricted MCP role, without granting
-- that role access to previous versions. Keep image bytes out of history.
CREATE FUNCTION public.capture_canvas_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.canvas_version (canvas_id, revision, title, document, saved_at)
  VALUES (OLD.id, OLD.revision, OLD.title, OLD.document, OLD.updated_at);

  DELETE FROM public.canvas_version
  WHERE canvas_id = OLD.id AND revision <= OLD.revision - 25;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.capture_canvas_version() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER capture_canvas_version
AFTER UPDATE ON public.canvas
FOR EACH ROW WHEN (NEW.revision > OLD.revision)
EXECUTE FUNCTION public.capture_canvas_version();
--> statement-breakpoint
-- Count published pixels without giving the MCP role read access to bytea columns.
CREATE FUNCTION public.canvas_share_bytes(owner_id text) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(octet_length(s.image) + coalesce((
    SELECT sum(octet_length(f.image)) FROM public.canvas_share_slide f WHERE f.token = s.token
  ), 0)), 0)::bigint
  FROM public.canvas c JOIN public.canvas_share s ON s.canvas_id = c.id
  WHERE c.user_id = owner_id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.canvas_share_bytes(text) FROM PUBLIC;
--> statement-breakpoint
-- Link tokens are only returned through an owner-scoped lookup. The MCP role
-- cannot scan the token columns in either of the two publication tables.
CREATE FUNCTION public.mcp_canvas_link_token(owner_id text, target uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.token FROM public.canvas c JOIN public.canvas_share s ON s.canvas_id = c.id
  WHERE c.user_id = owner_id AND c.id = target;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.mcp_canvas_link_token(text, uuid) FROM PUBLIC;
