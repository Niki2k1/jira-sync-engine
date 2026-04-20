import { index, integer, pgSchema, primaryKey, text } from "drizzle-orm/pg-core";
import { issues } from "./issues.ts";
import { sprints } from "./sprints.ts";

export const jiraSchema = pgSchema("jira");

/**
 * Junction table linking issues to all sprints they belong to.
 *
 * A Jira issue's `customfield_10020` is an ARRAY — when an issue carries over
 * from one sprint to the next, both the closed and active sprint remain on
 * the issue. The `issues.sprint_id` column only stores the first entry, so
 * this junction table preserves the full set.
 */
export const issueSprints = jiraSchema.table(
  "issue_sprints",
  {
    issueKey: text("issue_key")
      .notNull()
      .references(() => issues.key, { onDelete: "cascade", onUpdate: "cascade" }),
    sprintId: integer("sprint_id")
      .notNull()
      .references(() => sprints.jiraId),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.issueKey, t.sprintId] }),
    sprintIdx: index("issue_sprints_sprint_id_idx").on(t.sprintId),
  }),
);

export type IssueSprint = typeof issueSprints.$inferSelect;
export type NewIssueSprint = typeof issueSprints.$inferInsert;
