ALTER TABLE "jira"."sprints" ADD COLUMN "start_date" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jira"."sprints" ADD COLUMN "end_date" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jira"."sprints" ADD COLUMN "goal" text;