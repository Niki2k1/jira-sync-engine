import { index, integer, pgSchema, primaryKey, text } from "drizzle-orm/pg-core";
import { issues } from "./issues.ts";
import { organizations } from "./organizations.ts";

export const jiraSchema = pgSchema("jira");

export const issueOrganizations = jiraSchema.table(
  "issue_organizations",
  {
    issueKey: text("issue_key")
      .notNull()
      .references(() => issues.key, { onDelete: "cascade", onUpdate: "cascade" }),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizations.jiraId),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.issueKey, t.organizationId] }),
    orgIdx: index("issue_organizations_org_id_idx").on(t.organizationId),
  }),
);

export type IssueOrganization = typeof issueOrganizations.$inferSelect;
export type NewIssueOrganization = typeof issueOrganizations.$inferInsert;
