DROP TABLE IF EXISTS "jira"."attachments";
--> statement-breakpoint
CREATE TABLE "jira"."attachments" (
	"id" text PRIMARY KEY,
	"issue_id" text NOT NULL,
	"issue_key" text,
	"filename" text,
	"mime_type" text,
	"size" integer,
	"author_account_id" text,
	"author_name" text,
	"content_url" text,
	"thumbnail_url" text,
	"deleted" boolean DEFAULT false,
	"created" timestamp with time zone,
	"last_synced_at" timestamp with time zone
);
