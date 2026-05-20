import { index, pgSchema, text } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

/**
 * Jira issue links (the "is blocked by", "relates to", … relationships).
 *
 * A single Jira link has one shared `id` and is visible from both connected
 * issues — once as an `outwardIssue` and once as an `inwardIssue`. Rows are
 * stored canonically: `sourceKey` is the issue on the *outward* side (the one
 * that performs the verb, e.g. "blocks") and `targetKey` is the *inward* side
 * (the one that receives it, e.g. "is blocked by").
 *
 * `source_key`/`target_key` are deliberately not hard FKs — links can point at
 * issues outside the synced project set.
 */
export const issueLinks = jiraSchema.table(
  "issue_links",
  {
    id: text("id").primaryKey(), // Jira issuelink ID (shared by both sides)
    typeId: text("type_id"), // link type ID
    typeName: text("type_name"), // e.g. "Blocks", "Duplicate", "Relates"
    inward: text("inward"), // inward verb, e.g. "is blocked by"
    outward: text("outward"), // outward verb, e.g. "blocks"
    sourceKey: text("source_key").notNull(), // outward-side issue key
    targetKey: text("target_key").notNull(), // inward-side issue key
  },
  (t) => ({
    sourceIdx: index("issue_links_source_key_idx").on(t.sourceKey),
    targetIdx: index("issue_links_target_key_idx").on(t.targetKey),
  }),
);

export type IssueLink = typeof issueLinks.$inferSelect;
export type NewIssueLink = typeof issueLinks.$inferInsert;
