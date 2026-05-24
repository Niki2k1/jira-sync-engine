import { pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

/**
 * One row per item inside a Jira changelog history group.
 *
 * Jira groups simultaneous field changes under a single `history` (e.g. a
 * single transition that updates `status` + `resolution`). Each item inside
 * the history is stored as its own row, keyed by `"${historyId}-${itemIndex}"`
 * so re-syncing the same history is idempotent.
 */
export const changelog = jiraSchema.table("changelog", {
  id: text("id").primaryKey(), // synthetic: "${historyId}-${itemIndex}"
  issueId: text("issue_id").notNull(),
  issueKey: text("issue_key"),
  historyId: text("history_id"), // Jira changelog history group ID
  authorAccountId: text("author_account_id"),
  authorName: text("author_name"),
  field: text("field").notNull(), // "status", "assignee", "Sprint", custom field id, etc.
  fieldType: text("field_type"), // "jira" | "custom"
  fromValue: text("from_value"), // machine ID
  fromString: text("from_string"), // human-readable
  toValue: text("to_value"),
  toString: text("to_string"),
  created: timestamp("created", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Changelog = typeof changelog.$inferSelect;
export type NewChangelog = typeof changelog.$inferInsert;
