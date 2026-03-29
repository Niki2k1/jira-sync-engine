CREATE SCHEMA IF NOT EXISTS "jira";

--> statement-breakpoint
CREATE TABLE "jira"."comments" (
	"id" text PRIMARY KEY,
	"issue_id" text NOT NULL,
	"issue_key" text,
	"author" text,
	"author_account_id" text,
	"author_name" text,
	"author_avatar" text,
	"body" jsonb,
	"jsd_public" boolean DEFAULT true NOT NULL,
	"deleted" boolean DEFAULT false,
	"created" timestamp
	with
		time zone,
		"updated" timestamp
	with
		time zone,
		"last_synced_at" timestamp
	with
		time zone
);

--> statement-breakpoint
CREATE TABLE "jira"."issue_organizations" (
	"issue_key" text,
	"organization_id" integer,
	CONSTRAINT "issue_organizations_pkey" PRIMARY KEY ("issue_key", "organization_id")
);

--> statement-breakpoint
CREATE TABLE "jira"."issues" (
	"id" text PRIMARY KEY,
	"key" text NOT NULL UNIQUE,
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
	"impact" text,
	"urgency" text,
	"system_name" text,
	"order_number" text,
	"billing_target" text,
	"billing_status" text,
	"reporter_field" text,
	"owner_id" text,
	"time_estimate" integer,
	"time_spent" integer,
	"parent_key" text,
	"is_done" boolean DEFAULT false NOT NULL,
	"status_category_color" text,
	"description" jsonb,
	"deleted" boolean DEFAULT false,
	"created" timestamp
	with
		time zone,
		"updated" timestamp
	with
		time zone,
		"last_synced_at" timestamp
	with
		time zone
);

--> statement-breakpoint
CREATE TABLE "jira"."organizations" (
	"jira_id" integer PRIMARY KEY,
	"name" text NOT NULL
);

--> statement-breakpoint
CREATE TABLE "jira"."projects" (
	"id" text PRIMARY KEY,
	"key" text NOT NULL,
	"name" text,
	"project_type" text,
	"last_synced_at" timestamp
	with
		time zone
);

--> statement-breakpoint
CREATE TABLE "jira"."sprints" (
	"jira_id" integer PRIMARY KEY,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"board_id" integer
);

--> statement-breakpoint
CREATE TABLE "jira"."users" (
	"account_id" text PRIMARY KEY,
	"display_name" text,
	"email" text,
	"avatar_url" text,
	"last_synced_at" timestamp
	with
		time zone
);

--> statement-breakpoint
CREATE TABLE "jira"."worklogs" (
	"id" text PRIMARY KEY,
	"issue_id" text NOT NULL,
	"author" text,
	"comment" text,
	"time_spent_seconds" integer,
	"started" timestamp
	with
		time zone,
		"deleted" boolean DEFAULT false,
		"created" timestamp
	with
		time zone,
		"updated" timestamp
	with
		time zone,
		"last_synced_at" timestamp
	with
		time zone
);

--> statement-breakpoint
CREATE INDEX "issue_organizations_org_id_idx" ON "jira"."issue_organizations" ("organization_id");

--> statement-breakpoint
ALTER TABLE "jira"."issue_organizations" ADD CONSTRAINT "issue_organizations_issue_key_issues_key_fkey" FOREIGN KEY ("issue_key") REFERENCES "jira"."issues" ("key") ON DELETE CASCADE;

--> statement-breakpoint
ALTER TABLE "jira"."issue_organizations" ADD CONSTRAINT "issue_organizations_organization_id_organizations_jira_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "jira"."organizations" ("jira_id");