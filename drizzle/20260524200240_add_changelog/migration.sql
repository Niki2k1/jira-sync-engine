CREATE TABLE "jira"."changelog" (
	"id" text PRIMARY KEY,
	"issue_id" text NOT NULL,
	"issue_key" text,
	"history_id" text,
	"author_account_id" text,
	"author_name" text,
	"field" text NOT NULL,
	"field_type" text,
	"from_value" text,
	"from_string" text,
	"to_value" text,
	"to_string" text,
	"created" timestamp with time zone,
	"last_synced_at" timestamp with time zone
);
