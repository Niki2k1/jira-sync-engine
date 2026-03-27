import { boolean, integer, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const worklogs = jiraSchema.table("worklogs", {
  id: text("id").primaryKey(), // Jira worklog ID
  issueId: text("issue_id").notNull(), // parent issue ID — not a hard FK
  author: text("author"), // accountId
  comment: text("comment"), // serialized worklog comment
  timeSpentSeconds: integer("time_spent_seconds"),
  started: timestamp("started", { withTimezone: true }),
  deleted: boolean("deleted").default(false),
  created: timestamp("created", { withTimezone: true }),
  updated: timestamp("updated", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Worklog = typeof worklogs.$inferSelect;
export type NewWorklog = typeof worklogs.$inferInsert;
