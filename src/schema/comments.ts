import { boolean, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const comments = jiraSchema.table("comments", {
  id: text("id").primaryKey(), // Jira comment ID
  issueId: text("issue_id").notNull(), // parent issue ID — not a hard FK
  author: text("author"), // accountId
  body: text("body"), // serialized to plain text (ADF or string)
  deleted: boolean("deleted").default(false),
  created: timestamp("created", { withTimezone: true }),
  updated: timestamp("updated", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Comment = typeof comments.$inferSelect;
export type NewComment = typeof comments.$inferInsert;
