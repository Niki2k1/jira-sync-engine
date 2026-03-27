import { boolean, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const comments = jiraSchema.table("comments", {
  id: text("id").primaryKey(), // Jira comment ID
  issueId: text("issue_id").notNull(), // parent issue ID — not a hard FK
  issueKey: text("issue_key"), // denormalized for efficient joins, e.g. "AFS-123"
  author: text("author"), // accountId (kept for backwards compat)
  authorAccountId: text("author_account_id"),
  authorName: text("author_name"),
  authorAvatar: text("author_avatar"), // 48x48 avatar URL
  body: jsonb("body"), // Atlassian Document Format (ADF) stored as raw JSON
  jsdPublic: boolean("jsd_public").notNull().default(true), // Jira Service Desk visibility
  deleted: boolean("deleted").default(false),
  created: timestamp("created", { withTimezone: true }),
  updated: timestamp("updated", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Comment = typeof comments.$inferSelect;
export type NewComment = typeof comments.$inferInsert;
