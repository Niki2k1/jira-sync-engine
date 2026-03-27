CREATE SCHEMA "jira";
--> statement-breakpoint
CREATE TABLE "jira"."comments" (
	"id" text PRIMARY KEY,
	"issue_id" text NOT NULL,
	"author" text,
	"body" text,
	"deleted" boolean DEFAULT false,
	"created" timestamp with time zone,
	"updated" timestamp with time zone,
	"last_synced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jira"."issues" (
	"id" text PRIMARY KEY,
	"key" text NOT NULL,
	"summary" text,
	"status" text,
	"issue_type" text,
	"priority" text,
	"assignee" text,
	"reporter" text,
	"project_key" text,
	"project_id" text,
	"epic_id" text,
	"sprint_id" text,
	"labels" jsonb,
	"components" jsonb,
	"custom_fields" jsonb,
	"deleted" boolean DEFAULT false,
	"created" timestamp with time zone,
	"updated" timestamp with time zone,
	"last_synced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jira"."projects" (
	"id" text PRIMARY KEY,
	"key" text NOT NULL,
	"name" text,
	"project_type" text,
	"last_synced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jira"."users" (
	"account_id" text PRIMARY KEY,
	"display_name" text,
	"email" text,
	"last_synced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jira"."worklogs" (
	"id" text PRIMARY KEY,
	"issue_id" text NOT NULL,
	"author" text,
	"comment" text,
	"time_spent_seconds" integer,
	"started" timestamp with time zone,
	"deleted" boolean DEFAULT false,
	"created" timestamp with time zone,
	"updated" timestamp with time zone,
	"last_synced_at" timestamp with time zone
);
