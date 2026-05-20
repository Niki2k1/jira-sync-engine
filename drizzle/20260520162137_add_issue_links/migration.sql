CREATE TABLE "jira"."issue_links" (
	"id" text PRIMARY KEY,
	"type_id" text,
	"type_name" text,
	"inward" text,
	"outward" text,
	"source_key" text NOT NULL,
	"target_key" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "issue_links_source_key_idx" ON "jira"."issue_links" ("source_key");--> statement-breakpoint
CREATE INDEX "issue_links_target_key_idx" ON "jira"."issue_links" ("target_key");