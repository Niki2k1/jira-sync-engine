CREATE TABLE "jira"."issue_sprints" (
	"issue_key" text,
	"sprint_id" integer,
	CONSTRAINT "issue_sprints_pkey" PRIMARY KEY("issue_key","sprint_id")
);
--> statement-breakpoint
CREATE INDEX "issue_sprints_sprint_id_idx" ON "jira"."issue_sprints" ("sprint_id");--> statement-breakpoint
ALTER TABLE "jira"."issue_sprints" ADD CONSTRAINT "issue_sprints_issue_key_issues_key_fkey" FOREIGN KEY ("issue_key") REFERENCES "jira"."issues"("key") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "jira"."issue_sprints" ADD CONSTRAINT "issue_sprints_sprint_id_sprints_jira_id_fkey" FOREIGN KEY ("sprint_id") REFERENCES "jira"."sprints"("jira_id");